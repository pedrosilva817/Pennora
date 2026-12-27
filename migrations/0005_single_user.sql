-- Single-user app: once one user exists, the database itself refuses any other,
-- whatever code tries to create it (including older deployments that share this database).
CREATE TRIGGER IF NOT EXISTS single_user BEFORE INSERT ON users WHEN (SELECT COUNT(*) FROM users) > 0
BEGIN SELECT RAISE(ABORT, 'single user'); END;
