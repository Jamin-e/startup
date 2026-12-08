const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const express = require('express');
const { randomUUID } = require('node:crypto');
const app = express();
const DB = require('./database.js');
const validServices = require('../src/services.json');

const authCookieName = 'token';

// The service port. In production the front-end code is statically hosted by the service on the same port.
const port = Number(process.env.PORT || process.argv[2] || 4000);

// JSON body parsing using built-in middleware
app.use(express.json());

// Use the cookie parser middleware for tracking authentication tokens
app.use(cookieParser());

const path = require('path');

const frontendPath = path.join(__dirname, '..', 'dist');

app.use(express.static(frontendPath));

// Router for service endpoints
const apiRouter = express.Router();
app.use(`/api`, apiRouter);

apiRouter.get('/health', async (_req, res) => {
    try {
        await DB.ping();
        res.status(200).json({ status: 'ok', database: 'connected' });
    } catch (err) {
        console.error('MongoDB health check failed:', err);
        res.status(503).json({ status: 'error', database: 'unavailable' });
    }
});

// CreateAuth a new user
apiRouter.post('/auth/create', async (req, res) => {
    if (await findUser('email', req.body.email)) {
        res.status(409).send({ msg: 'Existing user' });
    } else {
        const user = await createUser(req.body.email, req.body.password);

        setAuthCookie(res, user.token);
        res.send({ email: user.email });
    }
});

// GetAuth login an existing user
apiRouter.post('/auth/login', async (req, res) => {
    const user = await findUser('email', req.body.email);
    if (user) {
        if (await bcrypt.compare(req.body.password, user.password)) {
            user.token = randomUUID();
            await DB.updateUser(user);
            setAuthCookie(res, user.token);
            res.send({ email: user.email });
            return;
        }
    }
    res.status(401).send({ msg: 'Unauthorized' });
});

// Restore the client session from the httpOnly authentication cookie.
apiRouter.get('/auth/me', verifyAuth, (req, res) => {
    res.send({ email: req.user.email });
});

// DeleteAuth logout a user
apiRouter.delete('/auth/logout', async (req, res) => {
    const user = await findUser('token', req.cookies[authCookieName]);
    if (user) {
        await DB.updateUserRemoveAuth(user);
        closeUserSockets(user.email);
    }
    res.clearCookie(authCookieName);
    res.status(204).end();
});

// Middleware to verify that the user is authorized to call an endpoint
async function verifyAuth(req, res, next) {
    const user = await findUser('token', req.cookies[authCookieName]);
    if (user) {
        req.user = user;
        next();
    } else {
        res.status(401).send({ msg: 'Unauthorized' });
    }
}


// GetSearch
apiRouter.get('/searches', verifyAuth, async (req, res) => {
    const searches = await DB.getSearches(req.user.email);
    res.send(searches);
});

// SubmitSearch
apiRouter.post('/search', verifyAuth, async (req, res) => {
    const searches = await updateSearches(req.user.email, req.body);
    broadcastMapUpdate(req.user.email, req.body);
    res.send(searches);
});

apiRouter.delete('/searches', verifyAuth, async (req, res) => {
    await DB.deleteSearches(req.user.email);
    res.send([]);
});

apiRouter.delete('/searches/:id', verifyAuth, async (req, res) => {
    const deleted = await DB.deleteSearch(req.user.email, req.params.id);
    if (!deleted) return res.status(404).json({ msg: 'Saved search not found.' });
    res.send(await DB.getSearches(req.user.email));
});

// Return the application's default page if the path is unknown
app.use((_req, res) => {
    res.sendFile(path.join(frontendPath, 'index.html'));
});

// Default error handler
/** @type {import('express').ErrorRequestHandler} */
function errorHandler(err, req, res, next) {
    if (res.headersSent) {
        return next(err);
    }

    console.error('Request failed:', err);
    res.status(500).json({
        type: err.name || 'InternalServerError',
        message: err.message || 'An unexpected error occurred.',
    });
}
app.use(errorHandler);


async function updateSearches(email, newSearch) {
    await DB.addSearch(email, newSearch);
    return DB.getSearches(email);
}

async function createUser(email, password) {
    const passwordHash = await bcrypt.hash(password, 10);

    const user = {
        email: email,
        password: passwordHash,
        token: randomUUID(),
    };
    await DB.addUser(user);

    return user;
}

async function findUser(field, value) {
    if (!value) return null;

    if (field === 'token') {
        return DB.getUserByToken(value);
    }
    return DB.getUser(value);
}

// setAuthCookie in the HTTP response
function setAuthCookie(res, authToken) {
    res.cookie(authCookieName, authToken, {
        maxAge: 1000 * 60 * 60 * 24 * 365,
        secure: true,
        httpOnly: true,
        sameSite: 'strict',
    });
}

const http = require('node:http');
const { WebSocketServer, WebSocket } = require('ws');

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', async (request, socket, head) => {
    const requestUrl = new URL(request.url, `http://${request.headers.host}`);

    if (requestUrl.pathname !== '/ws') {
        socket.destroy();
        return;
    }

    try {
        const cookies = parseCookies(request.headers.cookie || '');
        const user = await findUser('token', cookies[authCookieName]);

        if (!user) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
            return;
        }

        wss.handleUpgrade(request, socket, head, (webSocket) => {
            webSocket.user = { email: user.email };
            wss.emit('connection', webSocket, request);
        });
    } catch (error) {
        console.error('WebSocket authentication failed:', error);
        socket.destroy();
    }
});

wss.on('connection', (webSocket) => {
    webSocket.send(JSON.stringify({ type: 'connected' }));

    webSocket.on('message', async (rawMessage) => {
        let message;

        try {
            message = JSON.parse(rawMessage.toString());
        } catch {
            webSocket.close(1007, 'Invalid JSON');
            return;
        }

        if (message.type !== 'map.subscribe') {
            webSocket.send(JSON.stringify({ type: 'error', message: 'Unsupported message type.' }));
            return;
        }

        const service = message.service;
        if (service !== null && service !== undefined && !validServices.includes(service)) {
            webSocket.send(JSON.stringify({ type: 'error', message: 'Invalid service.' }));
            return;
        }

        webSocket.mapService = service || null;
        try {
            const searches = await DB.getSearches(webSocket.user.email);
            const features = filterSearchesForService(searches, webSocket.mapService);
            webSocket.send(JSON.stringify({ type: 'map.snapshot', features }));
        } catch (error) {
            console.error('Could not load WebSocket map snapshot:', error);
            webSocket.send(JSON.stringify({ type: 'error', message: 'Could not load map data.' }));
        }
    });
});

server.listen(port, () => {
    console.log(`Listening on port ${port}`);
});

function parseCookies(cookieHeader) {
    const cookies = {};
    for (const part of cookieHeader.split(';')) {
        const separator = part.indexOf('=');
        if (separator < 0) continue;
        const name = part.slice(0, separator).trim();
        try {
            cookies[name] = decodeURIComponent(part.slice(separator + 1).trim());
        } catch (error) {
            console.error('Cookie parsing failed:', error);
            return {};
        }
    }
    return cookies;
}

function filterSearchesForService(searches, service) {
    return service ? searches.filter((search) => search.service === service) : searches;
}

function closeUserSockets(email) {
    for (const client of wss.clients) {
        if (client.user?.email === email) client.close(1008, 'Logged out');
    }
}

function broadcastMapUpdate(email, update) {
    const payload = JSON.stringify({ type: 'map.updated', feature: update });

    for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN &&
            client.user.email === email &&
            (!client.mapService || client.mapService === update.service)) {
            client.send(payload);
        }
    }
}
