/** Erases one verb body's data type so a group command holds every verb with its own shape. */

import type { CommandBody } from '../../utils/cli/declaration.js';

/**
 * The group declaration carries one `Data` for every verb, so each typed verb body is adapted once at
 * this boundary: `run` keeps its own return type and `renderText` narrows the data it receives.
 */
export const commandBodyFor = <Data>(body: CommandBody<Data>): CommandBody<unknown> => {
  const renderText = body.renderText;
  return {
    ...body,
    renderText: renderText === undefined ? undefined : (data: unknown) => renderText(data as Data),
  };
};
