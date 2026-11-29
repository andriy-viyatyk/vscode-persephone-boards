// One job: the `vscode` side of `pages[...].screenshot`: find the live page and run the host wrapper over it.
import type { PageRegistry } from '../../debug/pageRegistry';
import { screenshotPage } from '../../debug/pageShot';
import type { ShotAnswer, ShotArgs } from '../../debug/pageShotProtocol';

export function createPageShotPort(pages: PageRegistry): (id: string, args: ShotArgs) => Promise<ShotAnswer> {
  return (id, args) => {
    const found = pages.get(id);
    if (!found) {
      return Promise.reject(new Error(`No live page ${JSON.stringify(id)}.`));
    }
    return screenshotPage(found, args);
  };
}
