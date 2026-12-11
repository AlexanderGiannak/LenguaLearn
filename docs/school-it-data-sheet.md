# LenguaLearn for school IT

One page for district approval. Draft of 2026-12-10. **Not legal advice. Items marked
"Review" need the district's or a lawyer's review.**

## What it is

A free website (no install, no ads, no tracking) where students practice Spanish vocabulary in
short timed sessions. Works in Chrome on Chromebooks; no extensions or plug-ins.

## Domains to allowlist

| Domain | Used for |
|---|---|
| `lengualearn.com` | The app |
| `media.lengualearn.com` | Word recordings and pictures |

Nothing else is loaded: no third-party scripts, fonts, analytics or ads.

## What students give us

Nothing personal. A student types a seat code from the teacher, gets a random handle (for
example `brave-otter-42`) and chooses a password. No name, no email, no Google sign-in, no
photo. Only the teacher knows which handle is which student; names a teacher types next to
seats stay in that teacher's browser and are never sent to us.

## What is stored

| Data | Kept |
|---|---|
| Handle and password hash | Until the account is deleted |
| Seat number and class membership | Until the class is deleted |
| Answers, practice time, review schedule | Until 30 days after the student's last class is deleted, or on district request |
| Typed answers (40 characters at most) | 90 days, then only right/wrong |
| Device cookie (random ID) | 90 days |
| IP addresses | Never stored |
| Encrypted backups | 28 days |

Teachers: name, email and password hash, until the account is deleted.

## Where it is stored and who handles it

| Service | Role | Student data |
|---|---|---|
| Railway, US East (Virginia) | App and database | Yes |
| AWS S3, US East (Ohio) | Encrypted nightly backups, deleted after 28 days | Yes, encrypted |
| AWS S3 and CloudFront | Recordings and pictures | No (content only) |
| AWS SES | Email to teachers and independent learners | No |
| OpenAI (text-to-speech, review), Anthropic (writing), Openverse (pictures) | Content made ahead of time | No, never |
| Google sign-in (if turned on) | Teachers and independent learners only | No |

Student data is never sent to an AI or text-to-speech provider, never sold, and never used for
marketing.

## Deletion

- A teacher deletes a class (after downloading its data); students with no other class are
  deleted after 30 days.
- A student can download their data and delete their account in Settings.
- The district can ask for deletion of one student, one class, or all its data: done within
  30 days, and logged. Backups age out within 28 days after that.

## Security

HTTPS everywhere; passwords hashed with Argon2; HTTP-only, Secure, SameSite cookies; every
teacher query limited to that teacher's classes; the database reachable only on Railway's
private network; sign-in rate limits per account and device (a whole class signing in from one
school IP address is expected and allowed). Breach notification: see the incident plan.

## Agreements

Designed for FERPA, COPPA, Tenn. Code 49-1-708 and Fla. Stat. 1006.1494. We expect to sign the
TN-NDPA through the Student Data Privacy Consortium. **Review:** confirm with the district.

## Contact

privacy@lengualearn.com
