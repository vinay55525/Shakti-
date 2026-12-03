const { handle } = require('../lib/handler');
module.exports = async (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const r = await handle({ method: req.method, body: req.body, headers: req.headers, ip }, process.env);
  res.status(r.status).json(r.json);
};
