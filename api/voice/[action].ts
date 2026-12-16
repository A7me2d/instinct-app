import speak from '../_lib/routes/voice-speak';
import transcribe from '../_lib/routes/voice-transcribe';
import { dispatch } from '../_lib/routes/dispatch';

/** /api/voice/transcribe and /api/voice/speak. */
export default dispatch('action', { transcribe, speak });
