const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');

router.get('/api/users/profile', userController.getProfile);
router.post('/api/users/register', userController.registerUser);
router.put('/api/users/update', userController.updateUser);

module.exports = router;
