const express = require('express');
const router = express.Router();
const Product = require('../models/Product');

router.get('/api/products/all', (req, res) => res.json([]));
router.patch('/api/products/secret-discount', (req, res) => res.json({})); // Dead route

module.exports = router;
