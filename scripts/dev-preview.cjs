const concurrently = require('concurrently');
const dotenv = require('dotenv');
const { randomBytes } = require('node:crypto');

const environment = {...process.env};
dotenv.config({ path: ['.env.local', '.env'], processEnv: environment, quiet: true });

environment.MIAODA_APP_TYPE = '3';
environment.MIAODA_LOCAL_DEV = '1';
environment.CYBERBOARD_LOCAL_PREVIEW = '1';
environment.CYBERBOARD_LOCAL_AI_PROXY_TOKEN = randomBytes(32).toString('hex');
environment.SERVER_HOST = '127.0.0.1';
environment.CLIENT_DEV_HOST = '127.0.0.1';
environment.FORCE_AUTHN_INNERAPI_DOMAIN ||= 'http://127.0.0.1:1';

if (!environment.SUDA_DATABASE_URL) {
  environment.FORCE_FRAMEWORK_DISABLE_DATAPASS ||= 'true';
}

const { result } = concurrently(
  [
    { name: 'server', command: 'npm run dev:server', env: environment },
    { name: 'client', command: 'npm run dev:client', env: {...environment, MINIMAX_API_KEY: ''} },
  ],
  { killOthersOn: ['failure', 'success'] },
);

result.catch(() => {
  process.exitCode = 1;
});
