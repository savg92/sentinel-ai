-- Recognitions are created from an event snapshot and only need the match
-- result (profile + similarity); the descriptor itself lives in
-- face_embeddings for enrolled identities. The Prisma schema already declares
-- this column optional, but 001 created it NOT NULL, so every live
-- recognition insert failed with a null-constraint violation.
ALTER TABLE face_recognitions ALTER COLUMN embedding DROP NOT NULL;
