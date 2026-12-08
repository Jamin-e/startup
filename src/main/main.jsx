import React from 'react';
import '../app.css';
import { GoogleMap } from './googleMap';

export function Main() {
    const [search, setSearch] = React.useState([]);
    const [query, setQuery] = React.useState('');
    const [service, setService] = React.useState('');
    const [error, setError] = React.useState('');
    const [mapLocation, setMapLocation] = React.useState('');
    const [mapService, setMapService] = React.useState('');

    async function removeSearch(id) {
        setError('');
        try {
            const response = await fetch(`/api/searches/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
            if (!response.ok) throw new Error(response.status === 401 ? 'Please log in again to delete searches.' : `Could not delete search (${response.status}).`);
            setSearch(await response.json());
        } catch (requestError) { setError(requestError.message || 'Could not delete search.'); }
    }

    async function clearSearches() {
        setError('');
        try {
            const response = await fetch('/api/searches', { method: 'DELETE', credentials: 'same-origin' });
            if (!response.ok) throw new Error(response.status === 401 ? 'Please log in again to clear searches.' : `Could not clear searches (${response.status}).`);
            setSearch([]);
        } catch (requestError) { setError(requestError.message || 'Could not clear searches.'); }
    }

    React.useEffect(() => {
        let cancelled = false;

        async function loadSearches() {
            try {
                const response = await fetch('/api/searches', {
                    credentials: 'same-origin',
                });

                if (!response.ok) {
                    throw new Error(
                        response.status === 401
                            ? 'Please log in to view saved searches.'
                            : `Could not load searches (${response.status}).`
                    );
                }

                const savedSearches = await response.json();

                if (!Array.isArray(savedSearches)) {
                    throw new Error('The server returned an invalid search list.');
                }

                if (!cancelled) {
                    setSearch(savedSearches);
                }
            } catch (error) {
                if (!cancelled) {
                    setError(error.message || 'Could not load searches.');
                }
            }
        }

        loadSearches()

        return () => {
            cancelled = true;
        };
    }, []);

    async function handleSearch(event) {
        event.preventDefault();
        setError('');

        const parts = query.split(',');

        if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
            setError('Enter a city and state');
            return;
        }

        const city = parts[0].trim();
        const state = parts[1].trim();

        const newSearch = {
            service: service,
            state: state,
            city: city,
            population: 100,
            heat: 1.15,
            oldData: new Date().toLocaleDateString()
        };

        try {
            const response = await fetch('/api/search', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                credentials: 'same-origin',
                body: JSON.stringify(newSearch),
            });

            if (!response.ok) {
                throw new Error(
                    response.status === 401
                        ? 'Please log in again before saving a search.'
                        : `Search failed (${response.status}).`
                );
            }

            const updatedSearches = await response.json();
            setSearch(updatedSearches);
            setMapLocation(`${city}, ${state}`);
            setMapService(service);
            setQuery('');
            setService('');
        } catch (error) {
            setError(error.message || 'Could not reach the server.');
        }
}


    return (
        <main>
            <section id="search">
                <form role="search" onSubmit={handleSearch} className="search-form">
                    <label htmlFor="query">City and State</label>
                    <input
                        type="text"
                        name="query"
                        id="query"
                        placeholder="City, State"
                        aria-label="City, State"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        required
                    />
                    <label htmlFor="service-select">Choose a service</label>
                    <select name="service" id="service-select" value={service} onChange={(event) => setService(event.target.value)} required>
                        <option defaultValue="" disabled hidden>Select an option...</option>
                        <option value="dentistry">Dentistry</option>
                        <option value="pediatrics">Pediatrics</option>
                        <option value="plumbing">Plumbing</option>
                        <option value="HVAC">HVAC</option>
                        <option value="electrical">Electrical</option>
                        <option value="generalContracting">General Contracting</option>
                        <option value="AutoRepair">Auto Repair</option>
                        <option value="lawncareLandscaping">Lawncare and Landscaping</option>
                        <option value="clinic">Clinic</option>
                        <option value="vetrinaryServices">Veterinary Services</option>
                        <option value="Daycare">Daycare</option>
                        <option value="WellnessFitness">Wellness and fitness</option>
                        <option value="Grocery">Grocery</option>
                        <option value="Food">Fast food and Restaurants</option>

                    </select>
                    <button type="submit">Search</button>
                </form>

                {error && <p role={"alert"}>{error}</p>}
            </section>

            <section id="savedSearches">
                <div className="saved-search-heading">
                    <h2>Saved searches</h2>
                    <button type="button" onClick={clearSearches} disabled={search.length === 0}>Clear searches</button>
                </div>
                <table>
                    <thead>
                    <tr>
                        <th>Search #</th>
                        <th>Service</th>
                        <th>State</th>
                        <th>City</th>
                        <th>Population</th>
                        <th>Heat</th>
                        <th>Oldest data</th>
                        <th>Actions</th>
                    </tr>
                    </thead>

                    <tbody id = "search-results">
                    {search.length > 0 ? (
                        search.map((item, index) => (
                            <tr key={index}>
                                <td>{index + 1}</td>
                                <td>{item.service}</td>
                                <td>{item.state}</td>
                                <td>{item.city}</td>
                                <td>{Number(item.population || 0).toLocaleString()}</td>
                                <td>{item.heat}</td>
                                <td>{item.oldData}</td>
                                <td><button type="button" onClick={() => removeSearch(item._id)} aria-label={`Delete ${item.city}, ${item.state} ${item.service} search`}>Delete</button></td>
                            </tr>
                        ))
                    ) : (
                        <tr>
                            <td colSpan="8">No results found.</td>
                        </tr>
                    )}
                    </tbody>
                </table>
            </section>

            <section id="map">
                <h2>Map</h2>
                <p>The map shows saved searches for the selected service and updates live when a new search is saved.</p>
                <GoogleMap location={mapLocation} service={mapService} />
            </section>


        </main>
    );
}
