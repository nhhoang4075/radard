/**
 * State of the chat docked beside the Điểm tin list. It belongs to the page, not to the selected item: choosing another
 * item changes nothing here; only an explicit open (a new question) or close does. `nonce` keys the chat session, so a
 * new question starts a new conversation and nothing else does.
 */
export type AskRequest = { eventId: number; title: string; question: string };
export type AskState = { current: (AskRequest & { nonce: number }) | null; nonce: number };
export type AskAction = { type: "open"; request: AskRequest } | { type: "close" };

export const initialAsk: AskState = { current: null, nonce: 0 };

export function askReducer(state: AskState, action: AskAction): AskState {
  if (action.type === "close") return state.current ? { ...state, current: null } : state;
  const nonce = state.nonce + 1;
  return { nonce, current: { ...action.request, nonce } };
}

/**
 * Search params of the full chat page for the docked conversation: the saved thread once the server has created it,
 * otherwise the drafted question (as before the dock existed), so the link is never dead.
 */
export function chatPageSearch(
  threadId: string | null,
  question: string,
): { thread: string } | { ask: string } {
  return threadId ? { thread: threadId } : { ask: question.slice(0, 400) };
}
