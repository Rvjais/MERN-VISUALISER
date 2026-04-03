const mongoose = require('mongoose');

// Never required or imported anywhere
module.exports = mongoose.model('ForgottenSessionStore', new mongoose.Schema({
    token: String
}));
