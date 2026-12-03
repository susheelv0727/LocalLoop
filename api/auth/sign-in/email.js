import { handleAuth } from '../../../server/auth-handler.js';

export const config = { api: { bodyParser: false } };
export default handleAuth;
