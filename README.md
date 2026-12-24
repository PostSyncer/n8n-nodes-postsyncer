# n8n-nodes-postsyncer

The official n8n community node for [PostSyncer](https://postsyncer.com). Schedule and publish posts, import media, reply to comments, read analytics, and start workflows from signed PostSyncer webhooks, on 14 social networks.

The package has no runtime dependencies, and the PostSyncer node works as an AI Agent tool (`usableAsTool: true`). The trigger checks the signature of every webhook it gets (Standard Webhooks, HMAC-SHA256).

## Installation

In the n8n app, open **Settings → Community Nodes**, click **Install**, enter `n8n-nodes-postsyncer`, tick the box to accept the risks of community nodes, and click **Install**. The **PostSyncer** and **PostSyncer Trigger** nodes then show in the nodes panel. See n8n's guide: [Install community nodes](https://docs.n8n.io/integrations/community-nodes/installation/).

To install it by hand (n8n in queue mode, or an n8n that can't reach npm), run this in the folder n8n keeps its data in (`~/.n8n` by default, also inside Docker):

```bash
mkdir -p ~/.n8n/nodes
cd ~/.n8n/nodes
npm install n8n-nodes-postsyncer
```

Restart n8n afterwards. See [Manually install community nodes](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/).

## Credentials

The node and the trigger share one credential, **PostSyncer API**.

1. In PostSyncer, open [Settings → API](https://app.postsyncer.com/settings/api) and click **New key**. Only a workspace owner can make keys. Keys work on every plan, Free included.
2. Choose the key's permissions. **Everything** covers every operation below. To give the key less, choose **Pick myself** and grant what your workflows use:

   | What you use | Permissions |
   |---|---|
   | The credential test, the workspace list, Workspace → Get Many | `workspaces:read` |
   | The account list, Account → Get Many | `accounts:read` |
   | Account → Create Connect Link | `accounts:create` |
   | Post → Get, Post → Get Many | `posts:read` |
   | Post → Create | `posts:create`. Add `posts:schedule` for **Schedule** and `posts:publish` for **Publish Now**. |
   | Post → Update | `posts:read` (the node reads the post first) and `posts:update`. Add `posts:schedule` to edit a scheduled post or to schedule one, and `posts:publish` for **Publish Now**. |
   | Post → Delete | `posts:delete` |
   | Post → Retry | `posts:publish` |
   | Media → Get Many | `media:read` |
   | Media → Import From URL | `media:create` |
   | Media → Delete | `media:delete` |
   | Comment → Get Many | `comments:read` |
   | Comment → Create / Reply | `comments:create` |
   | Analytics, every operation | `analytics:read` |
   | PostSyncer Trigger | `webhooks:read`, `webhooks:create` and `webhooks:delete`. Add `messages:read` for **Message Received**. |

   The full list is in [Authentication](https://postsyncer.com/docs/essentials/authentication#permissions).
3. In n8n, create a **PostSyncer API** credential and paste the key into **API Key**.
4. Leave **Base URL** as `https://postsyncer.com/api/v1`. Change it only if PostSyncer gives you another API address.

Save the credential. n8n tests it by listing your workspaces (`GET /workspaces`), so the key needs `workspaces:read`.

A key acts as the person who made it. In each workspace it can do only what that person's role allows. The trigger needs the person to be the workspace's owner or an admin, because only they can add webhooks.

## Operations

| Resource | Operations |
|---|---|
| Post | Create (draft, schedule at a time or the next queue slot, publish now, with media, first comment and an idempotency key), Get, Get Many, Update, Delete, Retry |
| Media | Import From URL (direct links, Google Drive, Dropbox, Unsplash, public social posts), Get Many, Delete |
| Account | Get Many, Create Connect Link |
| Workspace | Get Many |
| Comment | Get Many, Create / Reply |
| Analytics | Get Summary, Get Post Analytics, Get Account Analytics |

**Get Many** gives one item per post, file, account or comment. For posts, media and comments, turn on **Return All** to get every page, or set **Limit**. The node asks PostSyncer for the pages itself. Account → Get Many and Workspace → Get Many always give the whole list.

**Post → Create** asks what the post has in **Post Content**: **Text and Media** (the default), **Text Only** or **Media Only**. n8n then needs every field that choice shows, and **Account Names or IDs**. When the text or the media comes from an expression, one of them may come out empty in a run, but not both: the node then stops that item and names both fields.

**Post → Update** changes only what you add under **Update Fields**. The node reads the post, puts your changes in, and sends it back with the version it read. PostSyncer refuses the update (`409`) instead of overwriting when someone changed the post in between. Without **Schedule Type**, the post keeps its schedule: a scheduled post keeps its time (or moves to a new **Schedule Date** and **Schedule Time**), and a draft stays a draft.

## Example: schedule a post to two accounts

1. Add a **PostSyncer** node and pick your credential.
2. Set **Resource** to **Post** and **Operation** to **Create**.
3. Pick the **Workspace**.
4. Set **Schedule Type** to **Schedule (Time or Next Queue Slot)**.
5. Leave **Post Content** on **Text and Media**.
6. Fill in **Post Text**, for example `Our spring menu starts today.`
7. In **Account Names or IDs**, pick the accounts to post to, for example your Instagram and LinkedIn accounts.
8. In **Media URLs or Library IDs**, add a photo: a public link such as `https://cdn.postsyncer.com/examples/latte-art.jpg`, or a media library ID such as `9051`.
9. Under **Additional Fields**, add **Schedule Date** `2030-03-15`, **Schedule Time** `09:00` and **Schedule Timezone** `Europe/London`. Leave the date and time out to use the next free slot in the workspace's queue.
10. Run the node. Its output is the new post, with `status` `SCHEDULED` and its `scheduled_at`.

The node sends PostSyncer this request:

```http
POST /api/v1/posts
```

```json
{
  "workspace_id": 12,
  "schedule_type": "schedule",
  "content": [
    {
      "text": "Our spring menu starts today.",
      "media": ["https://cdn.postsyncer.com/examples/latte-art.jpg"]
    }
  ],
  "accounts": [{ "id": 301 }, { "id": 302 }],
  "schedule_for": { "date": "2030-03-15", "time": "09:00", "timezone": "Europe/London" }
}
```

When the post comes from a row or a form, set **Additional Fields → Idempotency Key** to that row's ID (for example `{{ $json.id }}`). A run retried within 24 hours then gets the post it already made instead of a second one.

## Example: reply to new comments with the trigger

1. Add a **PostSyncer Trigger** node and pick your credential.
2. Pick the **Workspace** and, in **Events**, choose **Comment Received**.
3. Add a **PostSyncer** node after it: **Resource** **Comment**, **Operation** **Create / Reply**, **Post ID** `{{ $json.data.post.id }}`, your reply in **Comment Text**, and under **Additional Fields**, **Parent Comment ID** `{{ $json.data.comment.id }}`.
4. Publish the workflow (on n8n 1.x, activate it).

PostSyncer sends webhooks only to public `https` addresses, so n8n must be reachable from the internet. On a self-hosted n8n, set [`WEBHOOK_URL`](https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/) to its public address. To try it on your own machine, put a tunnel such as ngrok or Cloudflare Tunnel in front of n8n and use the tunnel's address.

Each event starts the workflow with PostSyncer's request body:

```json
{
  "type": "comment.received",
  "id": "01q9aa9wn8k5r6t1n0xwdq7h3m",
  "timestamp": "2030-03-15T09:00:41+00:00",
  "workspace_id": 12,
  "data": {
    "post": { "id": 4821, "workspace_id": 12 },
    "account": { "id": 304, "platform": "mastodon", "name": "Halden Coffee", "username": "haldencoffee" },
    "comment": { "id": 9182, "author_name": "Jo", "content": "Mine came out like this!", "media": [] }
  }
}
```

Every event and its `data` are listed in [Webhook events](https://postsyncer.com/docs/webhooks/events).

### How the signing secret is used

There is nothing to copy or paste. The trigger gets the secret and keeps it itself:

1. When you publish the workflow, the trigger adds a webhook in PostSyncer for the workflow's address and the events you picked (`POST /webhooks`). PostSyncer answers with the webhook's signing secret, which starts with `whsec_`. PostSyncer shows a secret only this once, so the trigger saves it in the workflow's own data, next to the webhook's ID.
2. Each request PostSyncer sends carries three headers: `webhook-id`, `webhook-timestamp` and `webhook-signature`. The trigger signs `webhook-id.webhook-timestamp.body` (the raw body, unchanged) with HMAC-SHA256, using the secret, and compares the result with the signature in constant time. It also checks that the timestamp is no more than 5 minutes old.
3. A request that fails either check gets `401` and doesn't start the workflow. So does any request when the trigger has no secret saved, for example in a workflow copied from another n8n. To fix that, unpublish the workflow and publish it again: the trigger replaces the webhook and saves the new secret.
4. When you unpublish the workflow, the trigger deletes the webhook in PostSyncer.

**Verify Webhook Signature** is under **Options** and is on until you add it there and turn it off. With it off, any request to the workflow's address starts it, so leave it on.

## Compatibility

Needs n8n with community node support and Node.js 20.15 or later.

## Development

```bash
npm install
npm run build
npm test
```

## Links

- [PostSyncer for n8n](https://postsyncer.com/n8n): what the node does, its trigger events and example workflows
- [PostSyncer API reference](https://postsyncer.com/docs/api-reference/introduction)
- [Webhook events](https://postsyncer.com/docs/webhooks/events)
- [Verify webhook signatures](https://postsyncer.com/docs/guides/verify-webhooks)
