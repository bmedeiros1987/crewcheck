# CrewCierge Telegram categories

The existing message-bound inline menu now groups queries in two columns:

| | |
| --- | --- |
| Status | Programação |
| Pernoite | Saída |
| Diárias | Mais |
| Emergência | |

The root keeps only the daily questions. Status opens the private panel. Programação opens Hoje, Amanhã, Próxima, Escala, Radar and Portão. Pernoite reuses the existing saved-history reader and the existing app instructions for hotel/room registration; buttons explicitly say “no app”. Saída calls the existing handler directly. Mais opens Meteorologia, Bem-estar, Regulamentação, Financeiro and Atualizar. Submenus whose parent is the root show only Início; deeper submenus keep Voltar and Início. Legacy typed settings remain with their existing handler; this menu does not introduce its persistent reply keyboard. The greeting omits numeric identifiers and no longer puts a financial disclaimer ahead of the choices.

Queries call the existing reply producer directly with the validated profile and current conversation snapshot. No synthetic incoming update, invisible slash text, new financial calculator, new hotel selector or new transport catalogue is introduced. Flight/airport prompts retain their delivered-message correlation and Cancelar. Useful query results are retained when navigating away; only consumed controls are cleared.

Atualizar rereads the existing conversation snapshot and revalidates the owner before rotating the menu. It does not import a roster, sync IndexedDB, start a financial job, contact a provider or schedule notifications. Financeiro and Diárias show short unavailable states, with the reason under Detalhes and the existing authenticated web destination as a fallback. Neither claims that financial data are integrated into Telegram.

Opaque, bounded, single-use tickets remain tied to owner, chat, allowed actions and expiry. Tickets live in memory, so they used to die after 15 minutes or any restart (frequent on the Render free plan) and every old button answered “Este menu expirou”. Now a v1 button whose ticket is gone recovers as a fresh request from the verified owner of the private chat when its action is read-only navigation or a query (pages, Status, Atualizar, Reiniciar, Diárias/Financeiro, Revisar escala, existing commands, and opening a flight/airport question). Cancelar, Emergência, Fundamento pagination and answers to guided questions stay bound to their original ticket and still expire. A live ticket owned by another account is still rejected. Each callback revalidates private-chat identity; account changes around snapshot/producer awaits suppress former-owner output. Navigation edits retain the existing uncertainty fallback and retire superseded tickets. Callback values contain no account/roster identifiers and remain below Telegram's 64-byte limit. See the official [InlineKeyboardButton](https://core.telegram.org/bots/api#inlinekeyboardbutton) and [answerCallbackQuery](https://core.telegram.org/bots/api#answercallbackquery) contracts.

## Ownership and source limits

Inventory on 2026-10-19, base e8e89d5fc4dfe75659fb300adee73179c9ba10e1: #888 is a WhatsApp draft; #938 transport reference has no installed production catalogue reader; #1086 explicit hotel binding remains HOLD; #1113 and #1115 do not activate a server financial source. None is imported. No competing Telegram menu implementation was found in the open-PR inventory. The overlaps with #938's listed files are navigation fixtures only: the stay regression's root label (Hotéis → Pernoite) and Wellhub's guided Radar/Portão path (Programação). Its transport work is unchanged.

The legacy current-stay helpers infer intervals with default clocks or select persisted stays by date proximity. They are not proof of the active canonical stay. The menu therefore exposes actual saved history without labelling a saved record as the current hotel. No claim is made that a future approved, explicitly bound source would be unavailable. No room is read or exposed by the history reader.

No changes to financial/Home/phone/platform/auth domains, ASB measurement, the Vite hook, webhooks, credentials, services, operational flags or real data. No live Telegram or paid-provider tests. This is a draft for independent review; no merge/deploy is authorized by these tests.

## Offline validation

The same 156 navigation cases run raw and after full source materialization, with synthetic transport, identity and snapshots. They cover layout, real action selection, Voltar/Início, prompt correlation/cancel, one-use/concurrent replay, expiry/restart, private sender/chat checks, revocation, account replacement during reads, uncertain edits, short financial details and refresh isolation. Existing integration regressions exercise the actual materialized webhook/runtime/sender and factual handler. CI preserves raw/prepared logs, exact HEAD/base and source hashes for independent review.


## Review correction: public stay aliases

Independent review found that deriving all priority intents from visible labels dropped “Hotéis” when the root label became “Pernoite”. Keep existing public aliases in a separate explicit set. “Hotéis”/“Hoteis”, emoji Hotéis and Meu pernoite now leave an active Radar/METAR question and reach the existing stay handler, even when replying to an older message. Old prompt callbacks remain retired; callback validation is unchanged.

Counterproof on the first menu HEAD0880c039: the75 added alias/question/reply fixtures fail raw and materialized (81 pass/75 fail). With the correction, all156 cases pass raw and materialized; the materialized normalizer resolves each alias to /hoteis and the actual stay handler returns its existing menu without storage reads. CI14success/2skip and verified artifact12206380494 belong only to0880c039; they do not certify the correction. The corrected HEAD requires its own review and CI.

The final alias matrix expands to75 cases: five stay aliases × METAR/TAF/ATIS/Radar/Portão × no reply/current reply/old reply. It includes the reviewer's complete45-case reported subset plus Meu pernoite aliases. Each case verifies downstream handoff, the existing handler, retired callbacks and a nonresumable prior question. No callback rule is relaxed.
