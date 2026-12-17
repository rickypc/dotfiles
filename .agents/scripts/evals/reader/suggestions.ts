import { ROUTER_INSTRUCTIONS } from '../engine/provider.js';

export const ROUTER_SELECTION_MAX_NEW_TOKENS = 12;
interface SuggestionMessage {
  readonly content: string;
  readonly role: 'system' | 'user';
}

export const ROUTER_SELECTION_INSTRUCTIONS = ROUTER_INSTRUCTIONS;
export const routerSelectionMessages = (
  catalog: string,
  query: string,
): readonly SuggestionMessage[] => [
  {
    content: `${ROUTER_SELECTION_INSTRUCTIONS}\n\n${catalog}`,
    role: 'system',
  },
  {
    content: `Classify this request JSON only; do not answer or complete it. If it is incomplete or no description clearly owns it, return NO_SKILL.\n\n${JSON.stringify({ request: query })}\n\nReturn exactly one exact catalog skill name or NO_SKILL, with no other text.`,
    role: 'user',
  },
];
