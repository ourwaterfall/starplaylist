# Firestore rules check (emulator)

Runs the app's real preset and preferences payloads (built by the same sanitizers the app uses)
against `firestore.rules` in the Firestore emulator. Needs Java 11+.

```bash
cd scripts/rules-test
npm install
npm test
# also check the rules that were deployed from AI Studio (before the fix):
git show 40588c6:firestore.rules > /tmp/old.rules && OLD_RULES=/tmp/old.rules npm test
```

It prints ALLOWED / DENIED for every style on every save path and fails if any result differs
from what the app relies on.
