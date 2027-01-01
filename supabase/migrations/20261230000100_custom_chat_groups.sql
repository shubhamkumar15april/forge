-- Group chats that staff make themselves, without a batch. Their students are kept in
-- chat_members too, whose batch_id column now holds any group id.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS chat_groups (
    id text NOT NULL,
    branch_id text NOT NULL,
    name text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    archived_at timestamp with time zone,
    CONSTRAINT "PK_chat_groups" PRIMARY KEY (id),
    CONSTRAINT "FK_chat_groups_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "IX_chat_groups_branch" ON chat_groups (branch_id);

ALTER TABLE chat_members DROP CONSTRAINT IF EXISTS "FK_chat_members_batches_batch_id";

REVOKE ALL ON chat_groups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON chat_groups TO forge_runtime;

RESET search_path;
