const mongoose = require('mongoose');

module.exports = mongoose.model('ProductDatabase', new mongoose.Schema({
    price: Number,
    title: String
}));
