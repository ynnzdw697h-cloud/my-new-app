// Runs only from the Vercel queue (no public address): rings a finished kitchen timer
const { QueueClient } = require('@vercel/queue');
const { ringTimer } = require('./_timerpush');

module.exports = new QueueClient().handleNodeCallback(ringTimer);
