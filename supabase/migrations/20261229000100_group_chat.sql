-- Phase 5: group chat.
-- Every batch has its own chat group, so a group needs no row of its own: its id is the batch id
-- (and 'academy' is the whole-academy group). This table says which students are in each batch's
-- chat. Messages themselves are kept in Cloudflare Durable Objects, not here.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS chat_members (
    batch_id text NOT NULL,
    member_id text NOT NULL,
    branch_id text NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "PK_chat_members" PRIMARY KEY (batch_id, member_id),
    CONSTRAINT "FK_chat_members_batches_batch_id" FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_chat_members_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "FK_chat_members_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_chat_members_member" ON chat_members (member_id);

-- Students already in a batch join its chat.
INSERT INTO chat_members (batch_id, member_id, branch_id, added_by)
SELECT batch_id, member_id, branch_id, created_by FROM batch_members WHERE left_on IS NULL
ON CONFLICT DO NOTHING;

REVOKE ALL ON chat_members FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON chat_members TO forge_runtime;

RESET search_path;
