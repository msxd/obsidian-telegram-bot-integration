# Telegram Vault Bot

An Obsidian plugin that connects a personal Telegram bot to your vault.

It works in two directions:

- **Incoming.** The bot receives your messages and files them into notes by rules you set.
- **Outgoing.** The bot answers commands about what is in the vault, starting with tasks that
  are due.

The plugin is built for one person, one bot and one vault. It needs a Telegram account and a
bot of your own, and nothing else: no server, no account with me or any third-party service,
and the only host it ever talks to is `api.telegram.org`.

## Requirements

- Obsidian 1.11.0 or newer.
- Desktop only: the manifest is marked `isDesktopOnly`, and the plugin holds a long polling
  connection open while it listens.
- A bot token from [@BotFather](https://t.me/BotFather).

## Installation

The plugin is not in the community list yet, so install it by hand:

1. Download `main.js`, `manifest.json` and `styles.css` from a release.
2. Put them in `<vault>/.obsidian/plugins/telegram-bot-integration-by-msxd/`.
3. Reload Obsidian and enable the plugin in **Settings → Community plugins**.

## Setup

Everything lives in **Settings → Telegram Vault Bot**.

1. **Bot token.** Paste the token from @BotFather and press **Check token**. The plugin asks
   Telegram who the bot is and remembers its username.
2. **Allowed chats.** Write to your bot from Telegram, press **Refresh**, then **Allow** next to
   your own chat. Nothing happens until a chat is on this list: an empty list denies everyone.
3. **Rules.** Decide where messages land. A fresh install has a single default rule that takes
   everything.
4. **Receiving.** Switch it on. The plugin now watches for messages and files them.
5. **Command hints** (optional). Press **Update commands** to register the bot's commands with
   Telegram, so the chat suggests them while you type.

## Filing messages

Rules are checked top to bottom and the first match wins. Whatever no rule claims goes to the
default rule at the bottom, which cannot be removed.

Every rule decides on its own where and how a message is written:

| Field | What it does |
| --- | --- |
| Filter | Which messages the rule claims |
| Path | Where the note goes. Ending in `.md` names the note itself, anything else is a folder |
| Media path | Folder for photos, files and voice notes |
| Note name | Used when the path points at a folder |
| Heading | Written above the message body |
| Separate messages | Puts a horizontal rule before a message added to a note that already has content |

### Filters

| Filter | Matches |
| --- | --- |
| `{{all}}` | every message |
| `{{content~text}}` | the message contains `text` |
| `{{hashtag~tag}}` | the message carries `#tag` |

### Variables

Paths, note names and headings take the same variables:

| Variable | Value |
| --- | --- |
| `{{content:30}}` | first 30 characters of the message |
| `{{chat}}`, `{{chatId}}` | chat name and id |
| `{{topic}}`, `{{topicId}}` | forum topic name and id |
| `{{messageId}}` | message id |
| `{{user}}`, `{{userId}}` | sender username (or id when there is none) and id |
| `{{messageDate:YYYY-MM-DD}}` | date in the given format |
| `{{messageTime:HH:mm}}` | time in the given format |
| `{{hashtag:[0]}}` | first hashtag, without the `#` |
| `{{fileType}}` | `image`, `video`, `audio`, `voice`, `sticker` or `document` |
| `{{fileName}}`, `{{fileExt}}` | file name without the extension, and the extension (`pdf`) |

The file variables are empty for a message without a file, and their path segment disappears.
A picture or video sent as a file counts as `image` or `video`, not `document`. A photo or voice
note arrives without a name, so it gets one like `photo-4821`.

Date formats are [moment.js](https://momentjs.com/docs/#/displaying/format/) formats. The rule
editor shows a live preview of the path against a sample message, so there is no need to guess.

A path that already exists is appended to rather than overwritten, which is what makes
`Journal/{{messageDate:YYYY-MM}}.md` collect a month of messages in one note. Attachments are
downloaded into the media folder and embedded in the note.

### Delivery and retries

The receiver saves its position locally per bot and vault after each saved or intentionally
ignored update. A pending write records paths and a random identifier locally. A matching
temporary HTML comment prevents duplicate appends after an interrupted write. The receiver
removes its exact comment after verifying the saved offset. If cleanup fails, the next poll
retries only the recorded note and marker. Leave the comment in place during retries.
Older comments without a recorded cleanup job are left alone. Deleting a confirmed note
does not rewind the queue.
A temporary or unclear download failure or a failed write stops the batch and retries in order. Check the receiving status
and fix the cause promptly. Telegram retains pending updates for at most 24 hours.
A failed reaction does not cause a second write. Run only one receiver for each bot.

## Commands

Commands work in an allowed chat while receiving is on. A message that is not a command the
plugin knows stays a message and is filed as a note, so nothing is swallowed by a typo.

| Command | Answers with |
| --- | --- |
| `/tasks` | tasks due today |
| `/tasks 3` | tasks due today and the next two days |
| `/tasks 3 work` | the same, limited to the topic `work` |
| `/tasks2`, `/tasks5`, `/tasks7` | today plus 2, 5 or 7 days |
| `/topics` | the topic codes and where they point |

The number in a command name is **days ahead of today**, so `/tasks2` is the same three days as
`/tasks 3`. Any number works when typed by hand: `/tasks4` covers today plus four days.

### Note commands

Under **Note commands**, choose **Add command**, enter `shoppinglist` and select
`[[Home/Lists#Shopping#Groceries]]`. Type `#` inside the brackets to search headings.
The bot sends that section with its nested headings, stopping at the next heading of
the same or higher level. Use `[[Home/Lists]]` to share the whole note except YAML
frontmatter. Every allowed chat can request it, even if hidden from the command menu.
After changing menu entries, press **Update commands**.

Notes containing Markdown checkboxes use Telegram rich messages. The boxes show
the saved state only. No clicks or edits are synced back. In rich replies the note
link setting adds a plain filename, and URLs and embedded media remain text.
If Telegram explicitly rejects the method or format, the bot uses the original text
reply with checkbox symbols. A timeout does not trigger a duplicate send.

Long lists are sent in order in several messages. A continued list uses an ellipsis
for ancestors, and very deep items show a depth number. If delivery is uncertain,
the bot stops without resending. Request the command again if the reply is incomplete.

The saved path and heading chain must still match after a rename. Edit the command
to choose the new target. Duplicate heading chains are rejected. Task and topic
commands, including numbered variants, take precedence.

Run `node note-commands.test.mjs` from the project root for offline tests with a mock vault and Telegram API.

### Topics

A topic is a code word for one place in the vault. Add one under **Commands**: a code, and a
path to either a folder (every note inside it is searched) or a single note. Without a topic a
command searches the whole vault.

A topic can also answer to commands of its own. Switch **commands** on in its row and the bot
takes `/work`, `/work2`, `/work5` and `/work7` the same way it takes `/tasks`. This needs a code
Telegram accepts as a command name — lowercase letters, digits and `_` — and the names `tasks`,
`topics` and `tasks<number>` belong to the plugin itself.

Press **Update commands** after adding or removing topics: the list Telegram holds is replaced
whole, so it only changes when it is sent again.

### How tasks are read

Tasks are read in the [Tasks](https://publish.obsidian.md/tasks/) plugin's emoji format:

```markdown
- [ ] Call the doctor 📅 2026-09-20
```

- Only the due date (📅) counts. Other fields are recognised well enough to be kept out of the
  answer, but they do not decide anything.
- A task counts as open unless its status is `x`, `X` or `-`.
- The range runs from today forward. Tasks due before today are not reported yet.
- A task without a due date is never reported.

Notes are found through Obsidian's own metadata cache, so a search reads only the notes that
actually hold checkboxes, and it never writes anything.

### Links to notes

**Advanced options** at the bottom of the settings can link a task reply back to your notes.
Switched on, a reply groups tasks by the note they came from and names each note with a link,
in place of the topic header. The link is a template:

- `{vault}` is the vault name, `{notePath}` the note's path in the vault;
- both are URL-encoded, so `https://{vault}.example.com/{notePath}` for `01. Notes/test.md` in
  the vault `test` gives `https://test.example.com/01.%20Notes%2Ftest.md`;
- Telegram only makes links of http and https addresses. Anything else, `obsidian://` included,
  is sent as the plain note name.

## Privacy and safety

- **The bot token is stored in plain text** in `<vault>/.obsidian/plugins/<id>/data.json`.
  Obsidian offers no encrypted storage, so treat the vault as a secret. The token is never
  written to a notice, a log or the console.
- **The allowlist fails closed.** An empty list of allowed chats means nobody, not everybody.
  It is the only thing between the vault and anyone who finds the bot.
- **The command menu is public.** Anyone who finds the bot sees the list of commands, but only
  an allowed chat gets an answer.
- The only host the plugin contacts is `api.telegram.org`, and only to receive your messages,
  download what you attached and send what you asked for. There is no telemetry, and nothing
  leaves the vault unless a command asked for it.
- Note contents are only sent back to your own chat, in reply to a command.

## What it does not do yet

- Albums arrive from Telegram as separate messages, and each one is filed on its own.
- If Telegram explicitly rejects an oversized file or an invalid file identifier, the plugin
  saves the caption and a skipped attachment notice. Obsidian explains how to resend the file.
- Reloading the plugin during a download can occasionally cause a duplicate.
- An explanatory line between nested tasks can break their visual grouping in Telegram.
- In groups, check the bot token first. Without a known username the bot cannot distinguish
  a command addressed to another bot.
- A single-line code fence can confuse list detection. A line of dashes immediately below
  text can be a Setext heading. Leave a blank line before a horizontal rule.
- Receiver selection and races during device handover are deferred to the single-receiver branch.
- Edited messages are ignored on purpose, so an edit cannot land in a note a second time.
- Receiving is long polling only, without webhooks.
- Overdue tasks are not reported.
- There is no schedule: the bot answers when asked, and does not send anything on its own.

## AI-assisted development

AI tools were used during development. The maintainer is responsible for the final
implementation and releases.

## Development

```bash
npm install
npm run dev     # esbuild in watch mode, writes main.js with an inline sourcemap
npm run build   # type check, then a production build
npm run lint    # eslint, including the Obsidian plugin rules
```

The repository is meant to sit inside a vault at `<vault>/.obsidian/plugins/<id>/`, so a build
lands where Obsidian will load it. After a build, reload the plugin from **Settings → Community
plugins** to see the change.

## License

[MIT](LICENSE): use it, change it, ship it, as long as the copyright notice travels with it.

It grew out of the [Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin),
which is released under 0BSD and asks for nothing in return.
