# CAP and Poppy

How a CAP confirmation and a CAP handoff line up with the Personal Agent Protocol. This is a mapping, not a claim that the two are the same shape. CAP requests still follow the CAP specification. They carry no `Poppy-Approval`, `Poppy-Operation`, or `Poppy-Extensions` header.

Poppy 1.0 is frozen. Operations are extension version 3. Signed user approvals are a roadmap item in Operations 8.1: an approval today is the personal agent's statement, not a signature the company can check. The "asking the user" proposal is open, and its names are placeholders. Nothing below implements those names in CAP.

## Confirmations and operations

A CAP confirmation holds one action until the person decides on the company's page. A Poppy operation is one action the company will perform once, after an approval.

| CAP confirmation | Poppy Operations v3 | What differs |
| --- | --- | --- |
| `id` | `operation_id` | CAP's id is how the caller polls this confirmation. Poppy's id stays the same when the terms change, and a new `revision` names the new terms. CAP ends the old confirmation as `failed` and the caller asks again. |
| `summary` | `summary` | Both are the plain-language terms. Poppy's is optional. CAP's is required. |
| `authorization_details` | `terms` | CAP uses an array in the style of Rich Authorization Requests (RFC 9396). Poppy uses one object whose keys the company defines. A `purchase` entry is CAP's shape for a checkout card. It is not Poppy's `terms`. |
| `expires_at` | `expires_at` | Both are RFC 3339. CAP expires a confirmation within 10 minutes if no one decides. Work that already started, such as a payment, may stay `working` longer. |
| `url` | The company's own page, which Operations leaves to the company when it wants to see the person decide | The person opens it and decides there. The caller shows it and does not open it, approve, or pay. |
| `status: pending` | `approval_required` | Poppy returns that as a 403 with the operation. CAP returns the message as `done`, with the confirmation still `pending`. |
| `status: done` | `performed` | CAP may add `result.reference`, such as an order number, and `result.message`. |
| `status: denied` | The person declined | Poppy's `approval_declined` is the company refusing to perform, with an optional reason and alternative. That is closer to CAP's `failed`. |
| `status: failed` | A new revision when the terms change, or a decline | `result.reason: facts_changed` marks the first case: the price, a document, or other facts behind the approval changed. CAP does not charge a different amount on the old approval. The caller asks again. |
| `status: expired` | An approval after `expires_at` is not accepted | |
| `status: working` | The company must not answer as if a performance failed while it is still running | CAP also stays `working` when the company cannot tell whether the action took effect, such as a payment that timed out. `failed` means it did not. |
| One run of an approved action | Section 7: at most one performance | |
| No `Poppy-Approval` header | The personal agent resubmits the request with `Poppy-Approval`, `approver` of `user` or `agent` | CAP does not accept that header. The person approves on the company's page. |
| No signature | Operations 8.1: signed user approvals are on the roadmap | CAP does not add a key or a signature to a confirmation. |

The open proposal for asking the user, which depends on a `requires` proposal, sketches a step the company asks the person to take: a purpose, a delivery of `link` or `app`, and an answer URI, with outcomes of performed, declined, and expired. Those names are not final. CAP's confirmation `url` is the same idea as a link delivery: the person decides on the company's page. CAP does not add those fields.

## Handoff

Poppy's conversation (specification 8.7 and 8.9) can ask for a person and then keep the thread open. `handoff` is `none` or `pending`. When someone joins, `handoff` returns to `none` and `responder` becomes `human`. Company messages set `author.type` to `agent` or `human`. A direct conversation is a separate thread where the person talks to the company themselves. A value of `handoff` the personal agent does not know is treated as `pending`.

CAP finishes the message.

| CAP `handoff` | Poppy conversation | What differs |
| --- | --- | --- |
| `status: requested` | `handoff: pending` | CAP has no later state for "a person joined." The message is already `done`. |
| `summary` | The company agent's explanation | Written for the person. |
| `url` | A direct conversation, or the company's own page | The person continues there. A public CAP handoff includes it. A signed-in handoff may omit it when the company follows up with the account. |
| No staff replies on the message | `author.type: human`, `responder: human` | CAP does not relay a person at the company through the caller. |
| No streaming, no session | Sections 8.5 and 8.6 | A CAP message still `working` after 10 minutes is `failed`. |

Where Poppy fits better: a company with someone available now can answer inside the same conversation, and an agent with no screen, such as a voice assistant, can read that reply to the person. CAP does not do that. It matches a team that follows up, and it matches a chat page the person opens themselves.
