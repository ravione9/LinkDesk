-- Emergency cleanup when UI cleanup is unavailable (MySQL / LinkDesk DB).
-- Removes circuits whose ISP column is clearly a support-email, not a supplier name.

DELETE FROM circuits WHERE isp LIKE '%@%';