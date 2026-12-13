import { buildApp } from './app.js';
import { parseAllowedOrigins } from './cors.js';

let corsAllowedOrigins;
try {
  corsAllowedOrigins = parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
} catch (err) {
  console.error(JSON.stringify({ level: 'error', msg: err.message }));
  process.exit(1);
}

const fastify = buildApp({ corsAllowedOrigins });

fastify.listen({ port: process.env.PORT || 8080, host: '0.0.0.0' }, function (err, address) {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
  fastify.log.info(`server listening on ${address}`)
});
