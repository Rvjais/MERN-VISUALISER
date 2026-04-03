import axios from 'axios';

export const fetchUserProfile = () => {
    return axios.get('/api/users/profile');
}

export const registerUser = (data) => {
    return axios.post('/api/users/register', data);
}

export const updateUser = (data) => {
    return fetch('/api/users/update', { method: 'PUT', body: JSON.stringify(data) });
}

export const getAllProducts = () => {
    return fetch('/api/products/all');
}

export const clearSystemLogs = () => {
    return axios.delete('/api/system/logs');
}
