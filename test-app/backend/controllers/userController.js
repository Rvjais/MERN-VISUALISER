const User = require('../models/User');
const stripe = require('stripe')('sk_test_123');
const aws = require('aws-sdk');

exports.getProfile = async (req, res) => {
    const user = await User.findById(req.user.id);
    res.json(user);
};

exports.registerUser = async (req, res) => {
    res.send('registered');
};

exports.updateUser = async (req, res) => {
    res.send('updated');
};
