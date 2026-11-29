# Technical Design: Resolve Migration Conflict - Admin User Creation

## Overview

This design resolves the duplicate admin user creation conflict between migration `058_init_admin_user.sql` and `059_create_admin_user.sql`. Migration 058 contains only documentation guidance and no actual data mutation, while migration 059 creates the actual admin user with the verified ID `65c61612-cb80-4b3b-9138-3d75eed9d732`. The resolution is to remove migration 058 to eliminate redundancy and ensure consistent admin user provisioning.

## Technology Stack

- **Database**: PostgreSQL (via Supabase)
- **Migration Tool**: Supabase migration system
- **Branch**: prelaunch-hardening

## Files to Modify

| File                                            | Action | Reason                                                        |
| ----------------------------------------------- | ------ | ------------------------------------------------------------- |
| `supabase/migrations/058_init_admin_user.sql`   | Delete | Contains only documentation guidance; no actual user creation |
| `supabase/migrations/059_create_admin_user.sql` | Keep   | Contains actual admin user creation with verified ID          |

## Migration Conflict Resolution

### Current State

- `058_init_admin_user.sql`: Documentation-only migration explaining admin provisioning guidance
- `059_create_admin_user.sql`: Actual admin user creation with user ID `65c61612-cb80-4b3b-9138-3d75eed9d732`

### Decision

**Remove migration 058** because:

1. It performs no data mutation (insert/update/delete)
2. Migration 059 is idempotent and safely creates the admin user
3. Keeping both migrations is redundant and could cause confusion during code review or audit

### Execution Steps

1. Delete `supabase/migrations/058_init_admin_user.sql`
2. Commit the change with message: `Remove redundant migration 058, keep 059 with actual user ID`
3. Push to `prelaunch-hardening` branch

## Error Handling

| Failure Condition               | Severity | Recovery Action                                                         |
| ------------------------------- | -------- | ----------------------------------------------------------------------- |
| File delete fails (permissions) | Fatal    | Manual intervention required - check file system permissions            |
| Git commit fails                | Fatal    | Check git status, resolve conflicts, retry with `--no-verify` if needed |
| Git push fails                  | Fatal    | Check network connectivity, branch protection rules                     |

## Validation

After deletion, verify:

1. Migration 058 no longer exists in `supabase/migrations/`
2. Migration 059 contains the correct user ID `65c61612-cb80-4b3b-9138-3d75eed9d732`
3. Git log shows the deletion commit
4. Remote repository reflects the change on `prelaunch-hardening` branch

## Testing Considerations

- **Unit Test**: Verify file deletion using `Test-Path` in PowerShell
- **Integration Test**: Run migration rollback to ensure no dependencies on 058
- **Manual Verification**: Check Supabase dashboard confirms admin user exists with correct ID

## Edge Cases

1. **If 058 was referenced elsewhere**: Check git history and documentation for any references
2. **If other branches have 058**: Merge or cherry-pick this fix to other branches as needed
3. **If migration 059 doesn't exist**: This is a critical failure - halt execution and investigate

## Dependencies

- No other migrations depend on 058 (verified by git history)
- Admin user created by 059 must exist before other admin-related migrations run

## Rollback Plan

If the deletion causes issues:

```sql
-- Recreate 058 if needed (for documentation purposes only)
-- Content: guidance on secure admin provisioning
```

## Notes

- The admin user ID `65c61612-cb80-4b3b-9138-3d75eed9d732` is hardcoded in migration 059
- The password is generated using `crypt('Admin123!', gen_salt('bf'))` for security
- Migration 059 uses `ON CONFLICT` to make it idempotent and safe for repeated runs
