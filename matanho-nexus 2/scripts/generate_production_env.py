"""Generate local secrets without printing them. Review hostname before deployment."""
from pathlib import Path
import secrets
import sys
p=Path('.env.production')
if p.exists():raise SystemExit('Refusing to overwrite .env.production')
if len(sys.argv)!=2 or '://' in sys.argv[1] or '/' in sys.argv[1]:raise SystemExit('Usage: python scripts/generate_production_env.py nexus.example.com')
p.write_text(f'''APP_ENV=production
BOOTSTRAP_SEED=false
SECURE_COOKIES=true
REQUIRE_MFA_PRIVILEGED=true
DB_PASSWORD={secrets.token_hex(32)}
JWT_SECRET={secrets.token_hex(48)}
FIELD_ENCRYPTION_KEY={secrets.token_hex(32)}
DOCUMENT_ROOT=/data/documents
NEXUS_DOMAIN={sys.argv[1]}
CORS_ORIGINS=https://{sys.argv[1]}
ACCESS_TOKEN_MINUTES=30
SESSION_HOURS=10
''')
p.chmod(0o600)
print('Created .env.production; secrets were not printed. Store a secure recovery copy.')
