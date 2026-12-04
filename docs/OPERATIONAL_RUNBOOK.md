# NERVE Operational Runbook

## Monthly Database Backup Verification

**Purpose:** Ensure production database backups are current and can be restored if needed.

**Frequency:** Monthly (1st business day of the month)

**Owner:** DevOps / Platform Team

### Pre-Check Checklist

- [ ] You have Supabase project admin access
- [ ] You have access to the production database backups
- [ ] You have a backup restore test environment (staging Supabase project)
- [ ] You have read/write access to the team documentation

### Verification Steps

#### 1. Check Backup Status in Supabase Console

1. Log in to [Supabase Dashboard](https://supabase.com/dashboard)
2. Select the NERVE production project
3. Navigate to **Settings** → **Backups**
4. Verify the following:
   - [ ] At least one backup exists from the last 7 days
   - [ ] The backup size is > 1 MB (indicates data exists)
   - [ ] Backup status shows "Completed" (not "Pending" or "Failed")

**Expected output:**
```
Backup Type: Automatic
Backup Date: [Within last 7 days]
Database Size: [> 1 MB]
Status: Completed
```

#### 2. Verify Backup Recency

The last backup should be from:
- Yesterday or earlier (for daily backups)
- Within the last 7 days (Supabase retains 7-day rolling backup window)

If the most recent backup is older than 7 days, **escalate to DevOps lead immediately**.

#### 3. Spot-Check Backup Contents (Quarterly)

Once per quarter, perform a point-in-time restore test:

1. Create a temporary staging project (or use existing test project)
2. In Supabase console, select a backup from at least 2 weeks ago
3. Click **Restore to new project**
4. Wait for restore to complete (typically 10-30 minutes)
5. Connect to the restored database and run:

```sql
-- Verify critical tables exist and contain data
SELECT table_name FROM information_schema.tables 
WHERE table_schema = 'public' 
ORDER BY table_name;

-- Check product count
SELECT COUNT(*) as product_count FROM products;

-- Check order count
SELECT COUNT(*) as order_count FROM orders;

-- Check customer count  
SELECT COUNT(*) as customer_count FROM profiles;
```

6. Verify counts are non-zero (indicates data was backed up)
7. Delete the temporary restore project
8. Document results in the Monthly Backup Report

### Monthly Backup Report Template

Create a file: `docs/backups/BACKUP_VERIFICATION_YYYY_MM.md`

```markdown
# Backup Verification Report — [Month/Year]

**Date Checked:** [ISO date]
**Checked By:** [Your name]
**Status:** ✅ PASS / ❌ FAIL

## Findings

- Last backup: [date]
- Backup size: [X MB]
- Automated backups: [enabled/disabled]
- RTO (Recovery Time Objective): [X hours]
- RPO (Recovery Point Objective): [24 hours]

## Actions Taken

- [x] Verified backup status
- [ ] Performed restore test (if quarterly)
- [ ] Updated disaster recovery plan

## Escalations

None / [describe any issues]
```

### Emergency Restore Procedure

If a restore is needed:

1. Notify all team leads immediately
2. In Supabase console, select a backup close to the failure time
3. Click **Restore to new project**
4. Create a new project name (e.g., `nerve-prod-restore-[timestamp]`)
5. Wait for restore to complete
6. Update connection strings in Vercel:
   - `VITE_SUPABASE_URL` → new project URL
   - `VITE_SUPABASE_ANON_KEY` → new project anon key
7. Redeploy the application
8. Verify data integrity (sample critical orders, products)
9. Document the incident in the postmortem

### Backup Retention Policy

- **Automatic backups:** 7-day rolling window (Supabase free plan)
- **Manual backups:** Retained indefinitely (if purchased)
- **Archive strategy:** Monthly export to S3 (if applicable)

### Common Issues & Solutions

| Issue | Cause | Solution |
|-------|-------|----------|
| No backups showing | Backups disabled | Enable in Supabase Settings → Backups → Enable backups |
| "Backup size 0 B" | Backup failed or no data | Check Supabase logs; contact support if persists |
| Restore times > 1 hour | Large database | Expected for databases > 100 GB; plan accordingly |
| Access denied to backups | Permission issues | Verify you have admin role in Supabase org |

### Contacts

- **Supabase Support:** support@supabase.io
- **Internal Escalation:** [team-lead@nerveey.shop]
- **On-Call DevOps:** [on-call schedule link]

---

**Next Review Date:** [1st of next month]
