# Changelog

Breaking changes to the draft are listed here with what an owner or a caller has to change.

## 1.0 Draft, December 26, 2026, Note line

Nothing breaks. A door with no `Note` line still passes, and a caller that ignores `Note` still works.

- `agent.txt` may include one optional `Note` line, at most 200 characters, that describes something the site offers or links to a page. It is information from the site, not an instruction. `Ask` stays the fixed sentence.
- The door check tips, and does not fail, when `Note` is repeated, empty, or longer than 200 characters.

## 1.0 Draft, December 13, 2026, what failed means

An owner that marked a confirmation `failed` when it could not tell whether the action took effect changes that case to `working`. Callers change nothing.

- `failed` means the action did not take effect, so the caller may ask again. When the owner cannot tell, such as after a payment request times out, the confirmation stays `working` until the owner knows. A `done` or `failed` confirmation does not change again.
- New owner rule 9: end a confirmation as `failed` only when the action did not take effect.

## 1.0 Draft, December 13, 2026, confirmation end reason

Nothing breaks. A door that never sends `reason` is still a valid door. A caller that ignores it still reads `failed`.

- A `failed` confirmation may carry `result.reason`, a short code. `facts_changed` means what the person was asked to approve no longer holds, such as a new price or a revised document. The caller asks again. A caller treats a code it does not know as plain `failed`.
- An owner ending a purchase because the price, stock, or tax changed sets `reason` to `facts_changed`.
- The owner decides who may approve a confirmation, which need not be the person whose agent asked. `denied` and `expired` do not say who else was asked.

## 1.0 Draft, December 12, 2026, handoff and unknown fields

Nothing breaks. A door that never sends `handoff` is still a valid door. A caller that ignores it still gets the reply.

- A caller ignores a field it does not recognize on a message or a confirmation. That is what lets a later field arrive without a new version.
- A caller shows a confirmation `url` and `summary` to the person. It does not open the link, approve, or pay, and it does not report the action as done until `status` is `done`.
- A done message may include `handoff`, with `status` `requested`, `summary`, and an optional `url` on the company's site. A public handoff includes the `url`. A signed-in handoff may omit it when the company follows up with the account. The caller shows the summary and the link, and never says the issue is resolved. The owner does not ask the caller for an email address.
- The Personal Agent Protocol section notes how confirmations and handoff line up with Poppy operations and with Poppy's live handoff. The field mapping is in `poppy.md`. Poppy's signed approvals remain a roadmap item.

## 1.0 Draft, December 10, 2026, private_key_jwt

Nothing breaks. A public client that sends no assertion still logs in.

- The token endpoint and the revocation endpoint accept `none` and `private_key_jwt`. Metadata lists both in `token_endpoint_auth_methods_supported` and `revocation_endpoint_auth_methods_supported`.
- `private_key_jwt` applies when the caller's client metadata publishes a `jwks` or `jwks_uri`. The assertion is a JWT, `RS256` or `ES256`, with `iss` and `sub` equal to the `client_id`, `aud` set to the endpoint, `exp` within 5 minutes, and a one-time `jti`. A document with no keys uses `none` only. A document with keys may use either method. Doors do not take a client secret.

## 1.0 Draft, December 8, 2026, foundation timing

Nothing in the protocol changes. A door that already follows it still passes.

- The foundation commitment no longer transfers stewardship when three organizations serve CAP in production. Cosmic intends to transfer the specification, the reference code, and the trademarks once version 1.0 is final and a suitable foundation accepts the project.

## 1.0 Draft, November 18, 2026, the check rejects a second API

Nothing in the protocol changes. A door that already follows it still passes.

- The door check fails when the `Ask` line is present but is not the sentence in the spec. A missing `Ask` line stays a tip.
- When `agent.txt` has an `OAuth` line, the metadata has to include `device_authorization_endpoint`, `token_endpoint`, and `revocation_endpoint` as https URLs. `scopes_supported`, when set, may list only `read` and `write`.
- The check fails when `GET {CAP}/actions`, `/tools`, `/cart`, `/checkout`, or `/books` returns JSON that is not a CAP message. The CAP URL serves `/messages` and `/confirmations`. A visiting agent sends a message.
- A `POST` to `/messages` with no `CAP-Version` and no `CAP-From` must be `400` with `{"error": {"code", "message"}}`.
- Help cached as `public` is a tip in the check, not a failure, since December 3, 2026. CAP responses use `Cache-Control: no-store`.

## 1.0 Draft, November 14, 2026, listed in Poppy

Nothing breaks. This adds a way to be found and changes nothing on the wire.

- CAP is a Personal Agent Protocol extension named `conciergeprotocol.org/cap`, version `1`. A company lists it in `extensions` in its `poppy.json`, and its door in `agent.protocols` with that name as the `type` and the CAP URL as the endpoint. Personal agents that do not know CAP skip the entry. The door still publishes `agent.txt`.
- A company can log people in for both from one authorization server. A personal agent uses the redirect login with its Poppy client metadata document as `client_id`, adding `cap_from`. CAP's scopes and confirmations still apply on the door.
- The door check reads `/.well-known/poppy.json` when the site publishes one that lists this door. It fails when the endpoint is not the CAP line, the domain is not the host that serves the file, or the extension is missing. A site with no such file is unchanged.

## 1.0 Draft, November 12, 2026, structured results

Nothing breaks. A door that never sends items is still a valid door, and a caller that ignores them still gets the reply.

- A done message may include `items` and `as_of`. Each item is a product, offer, listing, article, or action the reply mentions. `type`, `title`, and `url` are required. Prices are decimal strings with an ISO currency, and `as_of` is required when any item has a price.
- An item price is what the person would have seen on the page at `as_of`. It is not a hold. Only a confirmation freezes a price. Checkout is not an item action.
- A caller asks with `"accept": ["items"]`, or `&accept=items` on a GET. A door that supports items says so with one line in its help. A door may also send items when the caller did not ask.
- At most 20 items. A malformed item is dropped. The reply still stands.
- The same GET within one minute now includes `accept`, so asking again with items is a new message.
- The caller card at `cap.txt` now says how to ask for items.

## 1.0 Draft, November 11, 2026, the check reads the login

Nothing in the protocol changes.

- When `agent.txt` has an `OAuth` line, the door check reads the authorization server metadata. The door fails unless `issuer` matches the `OAuth` line and `protected_resources` lists the `CAP` line, both exactly. The public question is still asked, so the report shows both.
- A `202` whose `Location` is on another origin gets a tip. The check reads the message on the CAP URL either way.

## 1.0 Draft, November 11, 2026, where tokens may go

Owners with their own authorization server have to add one metadata field. Owners on the reference server or `@conciergeprotocol/server` change nothing once they update.

- The authorization server's metadata lists the CAP URL in `protected_resources` (RFC 9728), exactly as the `CAP` line gives it. Before logging in, and before sending a token to a CAP URL, a caller checks that `issuer` is the `OAuth` line and that `protected_resources` lists the door's CAP URL. If not, it does not log in, and the door answers public questions only. Without this, any domain could name another company's authorization server in its `OAuth` line and receive the tokens the person granted to that company.
- A provider that hosts doors for several companies gives each its own issuer, so one company's token never goes to another's door.
- A `202`'s `Location` is on the CAP URL's origin. A caller never carries a token or `CAP-From` to a `Location` or redirect on another origin, and reads `{CAP}/messages/{id}` instead.

## 1.0 Draft, November 10, 2026, purchases

Nothing breaks. A purchase is a confirmed action, and callers that already handle confirmations handle it.

- A new `authorization_details` type, `purchase`, with `merchant`, `items`, `total`, and `currency`, and optional `subtotal`, `shipping`, and `tax`. Amounts are decimal strings. Callers can show one checkout card for every store.
- The person pays on the owner's page. A caller never receives a card or a payment token.
- An owner that sells through CAP stores the cart against the account. A cart that lives only in a browser session cannot be reached by the owner's agent.
- `result.reference` on a `done` confirmation is a short id the person can quote, such as an order number.
- The 10-minute limit is for deciding. Work that starts on approval, such as a payment, stays `working` until it ends.

## 1.0 Draft, November 8, 2026, Ask line and help

Nothing breaks. Callers that know CAP ignore both additions.

- Owners should add an `Ask` line to `agent.txt`, right after `Name`. It is one fixed sentence, copied exactly, with no URL in it, so it never drifts from the `CAP` line. In tests, general-purpose agents read `agent.txt` without it, skipped `Spec`, and went back to reading the site. With it, they posted to the door.
- `Protocol` and `CAP` are the only required lines. This was already true and is now stated once.
- Owners should answer a `GET` on the CAP URL and on `{CAP}/messages`, with no headers required, with `200` and a short plain-text help. Agents that browse open the CAP URL with a `GET` first, and an error page sent them back to reading the site.
- Owners should accept a public question as a `GET`: `{CAP}/messages?from=agent:{id}&message=...`, read back with `?from=` on the message URL. Many agents can only open URLs and could not reach a door at all. A `GET` never carries a login, and the same question from the same agent within a minute is asked once.
- A new caller rule: ask the door first when the question is one the company answers, say which answer came from the door, and check other sources for comparisons and reviews.
- The caller card opens with that rule. The reference server writes the `Ask` line and serves the help.

## 1.0 Draft, October 23, 2026, link the door from pages agents read

Nothing breaks. Callers still try `/agent.txt` first and ignore the homepage when that file is a valid door.

- Owners should add `<link rel="agent" href="https://{domain}/agent.txt">` on the homepage even when the root file is valid. The same `Link` header means the same thing. Agents that are reading the page find the door there.
- Owners should add one line to `llms.txt` that points at `/agent.txt` and says to ask there.
- Owners may list the file in `/.well-known/ai-catalog.json` with `type` `text/plain`. A site that publishes `/.well-known/ard.json` lists the same entry there.

## 1.0 Draft, October 23, 2026, finding the file

A host that cannot serve a file at the root can still publish a door. Nothing breaks for a site that already serves `/agent.txt`.

- A redirect from `/agent.txt` may go to any https URL. The company's domain is vouching for the target.
- When `/agent.txt` is missing, an HTML page, or has no `CAP` line, a caller reads the homepage. It follows `Link: <url>; rel="agent"` or `<link rel="agent" href="url">` in the head, then fetches that file once.
- The door belongs to the domain the caller asked. The host that served the file does not.
- A valid `/agent.txt` still wins. Callers do not look at the homepage.

## 1.0 Draft, October 19, 2026, hosted caller card

`Spec` now points at one hosted card. Nothing breaks: a door with its own card still works.

- Owners should set `Spec: https://conciergeprotocol.org/cap.txt` instead of copying the card to their domain. The hosted card covers every CAP 1.x door.
- A caller may skip fetching the card when it already knows CAP.
- The reference server writes the hosted `Spec` line by default. `agent.spec` still overrides it.

## 1.0 Draft, October 16, 2026, access scope

Logins can now ask to make changes. Nothing breaks: a login without `scope` reads, as before.

- A caller may send `scope=write` with either login. Owners that offer it list `scopes_supported: ["read", "write"]`.
- The person can allow changes, allow read only, or deny. The token response's `scope` says what was granted, and a renewed token keeps it.
- Owners may give write tokens a shorter lifetime and should have the person confirm actions that are hard to undo.
- A held action comes back as `confirmation` on a `done` message, with a `url` for the person and a `summary`. The caller polls `GET /cap/v1/confirmations/{id}` until it is `done`, `failed`, `denied`, or `expired`. The owner runs an approved action once.
- The reference server implements both: `oauth.write`, `oauth.write_access_token_seconds`, `scope` for the handler, `confirm` from the handler, `boot({ act })`, and a confirm page at `/oauth/confirm`. The store example adds gift wrap with a write login and a cancel that waits for the person's OK.
- New guide for owners: [Add login to your agent](login.md).

## 1.0 Draft, October 16, 2026, code login

A visiting agent can now log in with only HTTP. Owners with an `OAuth` line must support it. Callers no longer need a client document.

- The code login is the OAuth device authorization grant (RFC 8628). Metadata lists `device_authorization_endpoint`. The caller posts `client_id=agent:{id}`, tells the person the `verification_uri_complete` and `user_code`, and polls the token endpoint.
- The token is bound to that `CAP-From`. The owner shows the agent's name as not verified unless the `client_id` is a client document URL.
- The redirect login (PKCE with a client document) is now optional for owners.
- The reference server adds `/oauth/device` and an `oauth.device_interval` option.

## 1.0 Draft, October 16, 2026

Account login is now fully defined. Owners that answered account questions with tokens issued some other way need to adopt this flow. Callers need a client document.

- The `OAuth` line is the authorization server's issuer. Callers read its metadata (RFC 8414).
- Login is OAuth 2.1 with PKCE (`S256`). The visiting agent's `client_id` is a URL to its own client document, with `client_name`, `redirect_uris`, and `cap_from`. There is no registration step.
- The owner binds each token to the document's `cap_from`. Another `CAP-From` with that token is `403`.
- Refresh tokens rotate. Revocation follows RFC 7009. DPoP is optional.
- A redirect from `example.com` to `www.example.com` is followed when finding `agent.txt`.
- The reference server replaces its `demo_oauth` routes with a real authorization server, configured with an `oauth` block.

## 1.0 Draft

First public draft.

- One file, `agent.txt` at the root of the company's domain. The first line is `Protocol: CAP/1.0`.
- One object, the message, with the statuses `working`, `done`, and `failed`.
- Two endpoints: `POST /cap/v1/messages` and `GET /cap/v1/messages/{id}`.
- Follow-ups with `previous_message_id`. The owner rebuilds the thread from its own records.
- Account questions with an OAuth bearer token. `login_required` when no grant was sent.
