import { buildApp } from './app.js';

const fastify = buildApp();

fastify.listen({ port: process.env.PORT || 8080, host: '0.0.0.0' }, function (err, address) {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
  fastify.log.info(`server listening on ${address}`)
});
