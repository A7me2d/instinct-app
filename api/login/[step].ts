import code from '../_lib/routes/login-code';
import password from '../_lib/routes/login-password';
import start from '../_lib/routes/login-start';
import { dispatch } from '../_lib/routes/dispatch';

/** /api/login/start, /api/login/code and /api/login/password. */
export default dispatch('step', { start, code, password });
