
// Auto-detect API base URL logic extracted for testing
export const getApiBase = () => {
    // 1. Explicit override via Environment Variable (e.g. for local dev against remote API)
    if (process.env.REACT_APP_API_URL) {
        return process.env.REACT_APP_API_URL;
    }

    // 2. Development (npm start)
    // The development server doesn't pass requests on, so call the backend directly. Use
    // the hostname of the page: the browser wouldn't send the login cookie to another one.
    if (process.env.NODE_ENV === 'development') {
        const apiPort = process.env.REACT_APP_API_PORT || '18888';
        return `http://${window.location.hostname}:${apiPort}`;
    }

    // 3. Production / Docker / Network Access
    // In all other cases (Docker, IP access, reverse proxy), use relative path.
    // This lets Nginx handle the routing without CORS issues.
    return '';
};
