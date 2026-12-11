# LenguaLearn privacy policy

Draft of 2026-12-10, for the pilot. **Not legal advice. Sections marked "Review" need a
lawyer's or the district's review before accounts open to the public.**

LenguaLearn is a free website that teaches Spanish vocabulary. It has no ads, does not sell or
share data, and is built so that it does not need to know who students are.

Contact: privacy@lengualearn.com

## Who uses LenguaLearn

- **Class students** join with a seat code from their teacher. They get a random handle and
  choose a password. They never give a name, an email address, or any other personal
  information, and they are never offered Google sign-in.
- **Teachers** sign up with their name, email address and a password.
- **Independent learners** sign up with a username and a password, and may add an email
  address. They must be 13 or older.

## What we store, and for how long

This is the retention schedule. A nightly job enforces the limits that are not "until deleted".

| Data | Kept | Why |
|---|---|---|
| Handle or username, and password (stored only as a secure hash) | Until the account is deleted | Sign-in |
| Teacher name and email; learner email if given | Until the account is deleted | Sign-in, confirming the address, password reset |
| Class name, class settings, and each student's seat number | Until the class is deleted | The teacher's dashboard |
| Answers, practice time, and the review schedule for each word | Learners: until the account is deleted. Class students: until 30 days after their last class is deleted, or when the district asks | Scheduling reviews, dashboards |
| Typed answers (at most 40 characters) | 90 days, then only whether each was right is kept | Checking that answers are graded fairly |
| "Report a problem" messages: the reason, and for independent learners only up to 300 characters of their own words (email addresses, links, IP addresses and phone numbers removed) | Until the account is deleted | Fixing mistakes in words. Reviewers never see who sent a report |
| A random device ID in a cookie | 90 days | Counting failed sign-ins per device |
| A sign-in cookie | Until sign-out, or 7 days without use | Staying signed in |
| IP address | Never stored | Used in memory only, to slow down abuse |
| Encrypted backups of the database | 28 days, then deleted automatically | Recovering from a failure |

Names a teacher types next to seats, and the theme and sound settings, stay in that browser
(local storage). They are never sent to us.

### Written data retention policy

We keep personal information only as long as the table above says, and only for the purpose
it lists. When the time is up, or an account or class is deleted, the data is deleted from
the live database at once or by the nightly job, and from backups within 28 days. We do not
keep student data "just in case". **Review:** confirm this meets the amended COPPA rule's
retention-policy requirement (16 CFR 312.10) and the district's agreement.

## What we never do

- No ads, no third-party analytics, no trackers, no externally loaded fonts.
- No selling, renting or sharing of personal information, and no marketing use of class data.
- Student data is never sent to an AI or text-to-speech provider.
- No chat and no leaderboards: students never see each other.

Class data is used only to run the app and, with identities removed, to improve it (for
example, tuning the review schedule or finding questions that don't work).

## Who handles data for us

| Service | What it does | Student data? |
|---|---|---|
| Railway (US East, Virginia) | Runs the app and its database | Yes: this is where it lives |
| Amazon Web Services: S3 (US East, Ohio) | Encrypted database backups | Yes, encrypted, deleted after 28 days |
| Amazon Web Services: S3 and CloudFront | Word recordings and pictures (media.lengualearn.com) | No |
| Amazon Web Services: SES | Email to teachers and learners (confirmation, password reset) | No: class students have no email |
| OpenAI, Anthropic, Openverse | Writing and checking word content, recordings and pictures, ahead of time | No: content only |
| Google sign-in, when turned on | Sign-in for teachers and independent learners | No: never offered to class students |

## Your choices

- Any learner or student can download their data as a file and delete their account in
  Settings. Deletion takes effect at once.
- A teacher can delete a class, after downloading its data. Students with no other class are
  deleted 30 days later.
- A school district can ask for one student, one class, or all its data to be deleted. We do
  it within 30 days and keep a record that it was done (not the data).
- Parents of class students: contact the school, which manages the class. The school can ask
  us to delete a student's data.

## Children

Class students may be under 13. The school gives consent for their use of LenguaLearn for an
educational purpose, as COPPA allows; see the COPPA notice for schools
([coppa-notice.md](coppa-notice.md)). Independent learners must be 13 or older.
**Review:** confirm the school-consent basis under COPPA as amended in 2025.

## Security

Passwords are stored as Argon2 hashes. All traffic uses HTTPS. Teachers can see only their own
classes. The database is reachable only on Railway's private network. Backups are encrypted
and the key that writes them cannot read them. If student data is ever exposed, we follow the
incident plan ([incident-plan.md](incident-plan.md)).

## Laws this is designed for

FERPA, COPPA, the Tennessee Student Online Personal Protection Act (Tenn. Code 49-1-708) and
the Florida Student Online Personal Information Protection Act (Fla. Stat. 1006.1494).
**Review:** a lawyer should confirm compliance before public launch.

## Changes

We will post changes here with their date, and email teachers before any change that affects
class data.
