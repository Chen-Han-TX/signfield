# SignField

**SignField lets people answer web forms in ASL, and signs the answer back before anything is written.**

**[Try it](https://signfield.lighter-relay.workers.dev)** (no camera needed: tick "I do not sign") · **[Watch the film, 2:37](https://www.youtube.com/watch?v=QAGFOB2V4Vs)**

```html
<script src="https://your-server/signfield.js"></script>
```

That line adds an ASL button to supported fields on a form. Press it, and:

1. **Question.** An avatar signs the question.
2. **You sign.** You answer in ASL, to your camera.
3. **Check.** The avatar signs back what was understood, and the words are shown too. Sign or press Yes, and the field is filled. Sign or press No, and you sign again: the whole answer, or only the sentence that was wrong.

![Three screens from a live session on a phone-size page. First: the avatar signs back "The kitchen sink is leaking, and there is water on the floor." Second: it read "You can come on Monday." Third: after a NO and a new answer, it read "The day after Thursday." and shows Friday, January 1.](media/sign-back.png)

*A live session. The person in the small picture is a sample signer: an avatar, not a person. It signed "Friday", SignField read "Monday" and signed that back, the signer said NO and signed it another way.*

SignField writes after a Yes button press or a reading it recognizes as YES. Signed confirmations can be misread. SignField does not submit the form.

Built for the Sign-Speak IRIS 5 Hackathon, December 2026. All of it is new work.

## Why it signs back

Many Deaf people in the US have ASL as a first language and English as a second. A tool that turns ASL into English text helps with a form, but then the person has to proofread English that a machine wrote.

Machines do get it wrong, and they do not always know. In our tests a Sign-Speak avatar signed "You can come on Friday." The reader wrote *Wednesday* and gave itself a confidence of 0.99. No threshold catches that. Seeing WEDNESDAY signed back does.

## Try it

You need Node 20 or newer. There is nothing to install to run it.

```sh
npm run demo                              # no key, no credits: a local stand-in for Sign-Speak
SIGN_SPEAK_API_KEY=... npm start          # the real thing
```

Then open http://localhost:8787. Allow the camera, or tick **"I do not sign. Let a sample signer answer for me."** The sample signer is a Sign-Speak avatar in place of your camera. Its video goes through the same live recognition as a real camera, so it can be read wrong too.

In `npm run demo` the page says that nothing is really read: the answers come from a script.

`library.html` is a second, plain page with old styles, to show that SignField does not depend on the demo page.

## How it works

```mermaid
flowchart LR
  subgraph browser [The person's browser]
    form[Any web form]
    sf[signfield.js]
    form <-->|reads labels, writes confirmed answers| sf
  end
  server[Token server<br/>server/handler.js]
  subgraph ss [Sign-Speak]
    rt[Realtime session<br/>iris.5.view + iris.5.glimpse<br/>slg.3.md avatar<br/>sign activity detection]
    rest[client_secrets, usage, feedback]
  end
  sf -->|1. ask for a one-use secret| server
  server -->|secret key stays here| rest
  sf <-->|2. WebRTC: camera up, avatar down, events| rt
```

- **`public/signfield.js`** is the whole widget: one file, no dependencies, about 25 KB gzipped. Everything it draws is in shadow roots, so page styles and SignField do not touch each other.
- **`server/handler.js`** is one standard `fetch(Request) -> Response` function. It trades the secret key for a one-use client secret, sets the session so a page cannot ask for a dearer one, limits visitors, and checks recent usage against a spending threshold. Video never passes through it.
- **`mock/`** is a stand-in for the Sign-Speak API with real WebRTC, used by the demo mode and the tests.

What it uses from Sign-Speak:

| Part | Used for |
| --- | --- |
| `iris.5.view` over a realtime session | the final reading of each answer, and of a signed YES or NO |
| `iris.5.glimpse` interim readings | "Reading so far", while the person is still signing |
| `slg.3.md` with a transparent background | the avatar that asks, and signs the answer back |
| Sign Activity Detection (beta) | a second opinion on when signing starts and stops |
| `/feedback` | marks a reading good or bad. The person's words are sent only if they tick the box |

### Details that matter

- **From a sentence to a field.** "Please text me, do not call me." picks *Text message*. "The day after Thursday" becomes a date. If it could mean two things, SignField asks which.
- **The avatar signs what will be written**, not what was said. If you sign "tomorrow", it signs the date.
- **Friday.** The avatar's FRIDAY is hard to tell from WEDNESDAY (see below), so SignField signs "the day after Thursday" or fingerspells F-R-I.
- **Slow connection.** On a slow line the browser shrinks the camera picture until the signing is a blur. SignField measures this, says so, and marks the reading as not sure.
- **Lost connection.** It connects again by itself, twice, and keeps the answers.
- **Nobody signing.** The recognizer invents a sentence when it is shown a person sitting still. SignField needs a sign of signing before it believes one.
- **Typing is always there**, next to signing. For names, phone numbers and email it says that typing is safer.

## What we measured

All on the real API on December 29 and 30, 2026, from one computer on a slow long-distance link. **The signer was Sign-Speak's own avatar, not a person. These numbers say nothing about how well it reads people.**

| | |
| --- | --- |
| Avatar starts signing after being asked | 1.0 to 4.0 s |
| Final reading after the signing stops | 0.8 to 5 s |
| Connecting | 5 to 30 s. The question plays from a clip meanwhile |
| Cost of one answered field, with sign-back | about 0.15 to 0.35 credits |

"You can come on ___." signed by the avatar, read once each by `iris.5.view` from a file:

| Signed | Read | Confidence |
| --- | --- | --- |
| Monday, Tuesday, Wednesday, Thursday, Saturday | all right | 0.998 or more |
| Friday, on each of the three avatars | Wednesday, all three | 0.997 or more |
| F-R-I (fingerspelled) | Friday | 0.995 |

In live sessions the same Friday clip came back as Wednesday most times, once as Monday, and once correctly. In the frames we looked at, the avatar's hand for FRIDAY and for WEDNESDAY look the same to us. We are not fluent signers, so we cannot say which side is wrong.

## What is not proven

- **No Deaf person has tested SignField.** That is the first thing to do next, before anything else is built.
- We have not measured how well it reads real people, in real rooms, with real cameras.
- The avatar can sign a word wrong. That is why the words are always on screen as well.
- Signing YES or NO works, but short answers are misread more often than long ones. The buttons always work.
- Tested on the real API in Chrome, in Firefox, and in WebKit (Safari's engine), on one Mac, with the sample signer. Not tested in the Safari app itself or on a real phone.

## What it is not for

Small daily things: a repair, a haircut, a return, a library card. It does not replace an interpreter. For anything medical, legal, or about losing your home, ask for a qualified human interpreter.

## Privacy

- The camera is off until you press "Answer in ASL". It is paused while the avatar signs, and off when you close the panel. A red dot shows when video is being sent.
- Video goes straight from the browser to Sign-Speak. The token server never sees it. Sign-Speak's own terms apply to it.
- Password inputs are skipped. Detection of card numbers, IDs and one-time codes depends on labels and autocomplete hints. Mark sensitive fields with `data-signfield="off"`.
- The token server keeps a hash of the visitor's address for counting, and nothing else.

## Put it on your site

```html
<script src="https://your-server/signfield.js" data-avatar="v2-subject-2"></script>
```

| Attribute | On | Does |
| --- | --- | --- |
| `data-signfield-ask="What is broken?"` | a field | the question to sign. Without it: the label |
| `data-signfield-clip="/clips/broken.mp4"` | a field | a question recorded before, so it plays at once and costs nothing |
| `data-signfield-also="text, sms"` | an option or radio button | other ways to say it |
| `data-signfield="off"` | a field | no button |
| `data-signfield-say` | any element | adds a button that signs its text, for errors and receipts |

### Server settings

| Variable | Default | |
| --- | --- | --- |
| `SIGN_SPEAK_API_KEY` | | your secret key. Only the server reads it |
| `ALLOWED_ORIGINS` | same site only | other sites that may ask for sessions, or `*` |
| `SESSIONS_PER_HOUR`, `SESSIONS_PER_DAY` | 12, 40 | for each visitor |
| `CREDIT_CAP` | 330 | estimated 30-day spending threshold, checked with cached usage (not a hard cap) |

On Cloudflare Workers: `npx wrangler secret put SIGN_SPEAK_API_KEY`, then `npx wrangler deploy`. `wrangler.toml` is ready. Without a KV namespace the visitor limits are counted separately in each Worker instance, so they are loose. `CREDIT_CAP` is checked against Sign-Speak's own usage numbers.

## Tests

```sh
npm install    # puppeteer-core, only for the tests
npm test       # needs Google Chrome
```

- `test/read.mjs`: 107 checks: sentences turned into field values.
- `test/server.mjs`: the token server: key never leaks, limits, bad input, Sign-Speak down.
- `test/flow.mjs`: 21 walks through the page in real Chrome with real WebRTC against the stand-in: a whole form, one sentence signed again, a confident mistake, low confidence, a queue, a dropped line, a slow line, no credits, no camera, keyboard only, another site.
- `scripts/live.mjs` does the same walk on the real API. It spends credits and always hangs up.

## Licence

MIT. Third-party parts are listed in [CREDITS.md](CREDITS.md).
