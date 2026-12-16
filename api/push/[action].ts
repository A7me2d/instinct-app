import check from '../_lib/routes/push-check';
import seen from '../_lib/routes/push-seen';
import subscribe from '../_lib/routes/push-subscribe';
import unsubscribe from '../_lib/routes/push-unsubscribe';
import { dispatch } from '../_lib/routes/dispatch';

/** /api/push/subscribe, /unsubscribe, /seen and /check. */
export default dispatch('action', { subscribe, unsubscribe, seen, check });
