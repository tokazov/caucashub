# Explicit platform acknowledgement and order review

The public document catalogue is `frontend/legal/bundle.json`. A `draft`
catalogue does not activate new acknowledgement gates or permit order
confirmations. Its public API returns draft metadata, not unpublished legal text
or incomplete operator particulars. Publication is a separate owner decision.
Invalid catalogue configuration fails closed for new commercial actions.

The optional `public_operator_information=true` publishes only the independently
validated operator information page, including the current fee description.
The draft catalogue API exposes an `operator_information_published` flag, while
keeping documents empty and withholding the draft legal text. Terms, privacy
acknowledgements and bilateral signing remain disabled until the complete legal
bundle is published. Public operator information is not a transfer permit or an
assertion that the draft agreements have entered into force.

## Platform documents

`GET /api/legal/catalog` provides the published documents and server-computed
hashes. `GET /api/legal/status` is private. `POST /api/legal/accept` records
explicit acceptance of a particular terms version and, separately,
acknowledgement of a particular privacy notice. Registration accepts the same
`legal_acceptance` object and persists it in the registration transaction.
No historical account activity is backfilled as agreement. Privacy notice
acknowledgement is not marketing consent or a blanket basis for processing.

For a published catalogue, new registrations, cargo/transport publication,
responses, requests, counterparty selection and available paid-platform checkout
require current platform acknowledgements. Editing old records, cancellation,
chat, account access and old deal history are not gated by this acknowledgement.

## Selecting a counterparty is not the order confirmation event

New counterparty selections made under a published catalogue set
`deals.legal_workflow_required=true`. Existing deals retain false. The request,
chat and accepted counterparty can exist before the separate review is agreed.

Private `GET/POST /api/deals/{id}/order` exposes/proposes an immutable revision.
The server captures the actual parties and their owner-confirmed Georgian names,
original typed endpoints and full saved addresses, cargo and original date
ranges. The proposer explicitly specifies price, currency and payment terms;
an absent price is not silently converted into an agreed zero price.

For old transport requests lacking cargo particulars, only the current shipper
can explicitly supply the missing cargo description/weight in a new revision.
The old request is preserved. Vehicle capacity and vehicle notes never substitute
for the cargo. The other participant must review the same resulting snapshot.

Each `POST /api/deals/{id}/order/confirm` supplies the latest revision/hash and
an explicit personal assertion of authority to represent the named party.
Confirmations are attributable to the authenticated account and server time;
they are not a verification of civil identity or representative authority.
The deal lock serializes concurrent revisions/confirmations and retries.
Previous revisions and confirmations are retained. A completed two-party
agreement cannot be overwritten or replaced by this API; corrections need a
separately reviewed future process.

Required new deals cannot enter loading/transit, confirm delivery or issue their
first act until both participants confirm the same snapshot. Old deals retain
their prior workflow. New act/CSV fields come from the agreed snapshot rather
than later profile or listing edits. An already issued act archive is always
returned unchanged, including archives issued before this feature.

## Private copies and limits

`GET /api/deals/{id}/order?version=N` and `/order.pdf?version=N&lang=ru|ge`
are participant-only, `private, no-store`. The PDF states the actual draft,
one-party or two-party status and recorded UTC confirmation times. Its snapshot
hash does not claim a qualified electronic signature or trusted timestamp.
It does not replace an applicable consignment note, CMR or Revenue Service
procedure. Account city is not represented as a legal/postal address.

Three new tables and one false-default deal control are prepared only by the
guarded additive predeploy transaction. Startup/readiness stays read-only.
There is no existing-row inference, document backdating, customer migration,
new payment service, transfer-basis assertion or automatic data deletion.

Preserving rows is not equivalent to behavioural rollback compatibility. An old
API ignores the new required-order control. After a published catalogue has
created required new deals, rollback to that old API requires maintenance or a
forward fix; it must not be presented as enforcing the new confirmation gates.
