// One job: the page end of a board's exposed-model channel (`persephone.aiVision`, US-043), built from the installed
// debug page. Messages carry the document's load id, so the host drops a late one from a replaced document. DOM-free.
import type { InstalledDebugPage } from './debugPage';
import type { AppChannel } from './persephone/types';

/** A channel that goes nowhere: the debug page could not be installed, so the model is simply never registered. */
export const DETACHED_APP_CHANNEL: AppChannel = { emit: () => undefined, handle: () => undefined };

export function createAppChannel(page: InstalledDebugPage | undefined): AppChannel {
  if (!page) {
    return DETACHED_APP_CHANNEL;
  }
  return {
    emit: (event, data) => page.emit('app', { event, data }),
    handle: (command, handler) => {
      page.registerCommand(command, handler);
    },
  };
}
