# n8n-nodes-postsyncer

Official n8n community node for [PostSyncer](https://postsyncer.com) — schedule, publish, import media, reply to comments, read analytics, and receive signed webhooks across 14+ social networks.

- **Zero runtime dependencies** (meets n8n Cloud Verified Community Node requirements).
- **AI Agent ready** (`usableAsTool: true`).
- **Instant signed webhooks** (`PostSyncerTrigger` with Standard Webhooks HMAC-SHA256 verification).

## Nodes included

1. **PostSyncer** (`postSyncer`):
   - **Post**: Create (draft / schedule / queue / publish now + media + first comment + idempotency key), Get, Get Many, Update, Delete, Retry
   - **Media**: Import From URL (direct files, Google Drive, Dropbox, Unsplash, social posts), Get Many, Delete
   - **Account**: Get Many, Create Connect Link
   - **Workspace**: Get Many
   - **Comment**: Get Many, Create / Reply
   - **Analytics**: Get Summary, Get Post Analytics, Get Account Analytics
2. **PostSyncer Trigger** (`postSyncerTrigger`):
   - Auto-registers and cleans up signed PostSyncer webhooks (`POST /webhooks` / `DELETE /webhooks/{id}`).

## Credentials

Create an API key in PostSyncer under **Settings → API** and paste it into the **PostSyncer API** credential in n8n.

## Development & verification

```bash
npm install
npm run build
npm test
```
