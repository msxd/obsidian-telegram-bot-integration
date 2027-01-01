# Telegram Vault Bot

An Obsidian plugin that connects a personal Telegram bot to your vault.

The plugin files incoming messages and attachments into notes using your rules.
From an allowed chat you can request a task report, a whole note or a section.
It runs in Obsidian and talks directly to `api.telegram.org`. You need a Telegram
account and your own bot. There is no separate server to run.

## Requirements

- Obsidian 1.11.0 or newer.
- Desktop only: the manifest is marked `isDesktopOnly`, and the plugin holds a long polling
  connection open while it listens.
- A bot token from [@BotFather](https://t.me/BotFather).

## Installation

For a manual installation, use all three files from the same release.

1. Download `main.js`, `manifest.json` and `styles.css` from a release.
2. Put them in `<vault>/.obsidian/plugins/telegram-bot-integration-by-msxd/`.
3. Reload Obsidian and enable the plugin in **Settings → Community plugins**.

## Setup

Open **Settings → Telegram Vault Bot**. The **Telegram** section puts **Commands**,
**Note Commands** and **Manage commands** directly below the token field.

1. **Bot token.** Paste the token from @BotFather and press **Check token**. The plugin asks
   Telegram who the bot is and remembers its username.
   **Group chats.** Use **Check token** before enabling receiving in a group.
   Without a saved bot username, the plugin may answer commands addressed to another bot.
2. **Allowed chats.** Write to your bot from Telegram, press **Refresh**, then **Allow** next to
   your own chat. Nothing happens until a chat is on this list: an empty list denies everyone.
3. **Rules.** Decide where messages land. A fresh install has a single default rule that takes
   everything.
4. Under **Receiving**, enable **Receive messages**. Optionally select a reaction for saved messages.
5. Open **Manage commands** to preview the public command menu. Choose **Apply to Telegram**
   when you want to register it.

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
A failed reaction does not cause a second write. If Telegram explicitly rejects a file as
too large or its identifier as invalid, the plugin saves the caption and a skipped attachment
notice. Obsidian explains how to resend the file. Albums are filed one message at a time.
Edits to previously sent messages are ignored. Run only one receiver for each bot.

## Commands

Commands work in allowed chats while receiving is on. Send a command on one line.
Unknown commands and multiline messages follow the usual filing rules. A recognised
command with invalid arguments returns usage guidance.

| Command | Answers with |
| --- | --- |
| `/tasks` | tasks due today |
| `/tasks 3` | tasks due today and the next two days |
| `/tasks 3 work` | the same, limited to the topic `work` |
| `/tasks2`, `/tasks5`, `/tasks7` | today plus 2, 5 or 7 days |
| `/topics` | the topic codes and where they point |

The number in a command name is **days ahead of today**, so `/tasks2` is the same three days as
`/tasks 3`. Request 1–90 days with a space or use a suffix of 0–89.
For example, `/tasks4` covers today plus four days.

### Note commands

In **Telegram** → **Note Commands**, choose **Add command**, enter `shoppinglist` and select
`[[Home/Lists#Shopping#Groceries]]`. Type `#` inside the brackets to search headings.
The bot sends that section with its nested headings, stopping at the next heading of
the same or higher level. In Markdown, `---` immediately below text can turn that text into a
Setext heading. Leave a blank line before a horizontal rule. Use `[[Home/Lists]]` to share the whole note except YAML
frontmatter. Every allowed chat can request it, even if hidden from the command menu.
Press **Save**, then send `/shoppinglist` to the bot. Use **Manage commands** to choose
which names appear publicly.

#### Optional task filters

Each note command has independent filters. Existing commands and new commands start
with no restrictions. All selected conditions must match.

| Setting | Choices |
| --- | --- |
| **Task status** | All tasks, incomplete, or completed (including cancelled) |
| **Due date** | Any, with due date, or without due date |
| **Due through** | No cutoff, today, tomorrow, or in N days (0–36500) |

A cutoff includes overdue tasks and the last day, using the local date when the
command runs. It requires a due date. Only the Tasks field `📅 YYYY-MM-DD` counts.
For example, **Incomplete** and **Tomorrow** show unfinished tasks due by the end
of tomorrow, including overdue ones. To see undated tasks, choose **Without due date**
and **No cutoff**.

The reply keeps headings, ordinary text, fenced code and task order. With **Incomplete**,
a completed or cancelled parent hides all its descendant tasks, even unchecked ones.
Other filters evaluate each task individually. Explanatory text stays visible.
Filters do not modify the note or limit access to the remaining text.

#### Reply formatting

Replies with standard bullet checkboxes (`- [ ]` or `- [x]`) use Telegram rich messages.
Numbered tasks and custom status markers may appear as text. The boxes show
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

### Topics

Open **Telegram** → **Commands** to add or edit a topic. Enter a folder path to search
all notes inside it, keep a plain file path, or select a note from the suggestions.
Type `#` inside the brackets to choose a heading, for example `[[Home/Lists#Shopping]]`.
The task search includes nested sections and stops at the next peer or higher heading.
Missing or ambiguous headings never expand the search to the entire note.
Without a topic the command searches the whole vault.

A topic can also answer to commands of its own. Switch **Commands of its own** on in its row and the bot
takes `/work`, `/work2`, `/work5` and `/work7` the same way it takes `/tasks`. This needs a code
Telegram accepts as a command name — lowercase letters, digits and `_` — and the names `tasks`,
`topics` and `tasks<number>` belong to the plugin itself.

### Manage commands

Open **Manage commands** in the **Telegram** section. Select standard, topic and note commands,
edit descriptions or use **Reset** to restore a default description. The preview shows
the public list in order. Hiding a command leaves manual use and chat permissions unchanged.
The topic's own command switch still controls whether its shortcuts work.

**Cancel** discards edits. **Save** stores them locally. Only **Apply to Telegram** saves
and replaces the bot's default menu, including clearing it if nothing is selected.
If Telegram fails to confirm, your saved choices remain available for retry.
Opening and editing the menu make no Telegram requests.

Existing note visibility is preserved. Choices follow renamed notes and topics by ID.
Deleting a command removes its preferences. Apply again after adding, renaming or removing
commands. Select up to 100 commands with names of 1–32 lowercase English letters, digits
or underscores and single-line descriptions of 1–256 characters.

### How task reports work

Tasks are read in the [Tasks](https://publish.obsidian.md/tasks/) plugin's emoji format:

```markdown
- [ ] Call the doctor 📅 2026-09-20
```

- Only the due date (📅) determines the report date. The report omits Tasks metadata.
- A task counts as open unless its status is `x`, `X` or `-`.
- `/tasks` and topic reports show open tasks from today through the requested end date.
  Overdue and undated tasks can appear in **Note Commands** replies.

The scanner uses Obsidian's metadata cache to skip files without checkboxes when
possible. Section searches check the heading outline against the note. Searches
never write to the vault.

### Links to notes

Open **Advanced → Advanced options** and turn on **Link notes in task replies**.
Task reports group results by source note. Plain note replies can also include the
link. Rich checkbox replies display the filename. The **Note link** template accepts
`{vault}` and `{notePath}`. Both values are URL-encoded. For example,
`https://{vault}.example.test/{notePath}` becomes
`https://test.example.test/01.%20Notes%2Ftest.md` for `01. Notes/test.md` in vault
`test`. Only HTTP and HTTPS templates produce clickable links. Other schemes,
including `obsidian://`, produce a plain filename.

These URLs are illustrative only. The `.test` domain is reserved for testing.
A local network may resolve `example.test` to a test server.
You choose the service and are responsible for deciding whether to trust it with
your vault name and note paths.

## Privacy and safety

- **The bot token is stored in plain text** in `<vault>/.obsidian/plugins/<id>/data.json`.
  Protect the vault and any synced copies or backups.
- **Allowed chats** are checked by chat ID. An empty list denies everyone. In an
  allowed group, members can invoke commands and read replies. `/topics` lists topic
  codes and configured paths. Only allow chats you trust.
- **The command menu is public.** Names and descriptions can be visible to anyone
  who finds the bot. Keep sensitive details out of them.
- The plugin uses the Telegram Bot API for token checks, chat discovery, receiving
  updates, file downloads, reactions, replies and explicit menu registration. It
  has no telemetry. Replies and configured web links can reveal note names, paths
  or vault contents to Telegram and the receiving chat.

## Known limitations

### Runtime & Scheduling

- Run one receiver per bot. Receiving uses long polling and requires Obsidian
  to stay open. There is no device selector or automatic handover.
- Reports and reminders cannot be scheduled. Send a command to request a report.
- For date ranges, see [How task reports work](#how-task-reports-work).
- A trailing digit in a topic code can also mean a number of days. A topic named
  `work2` takes precedence over the two-day suffix on `work`. Use `/tasks 3 work`
  for that range or choose codes ending in a letter.
- Reloading the plugin during an attachment download can occasionally create a
  duplicate. Wait for the download to finish before reloading.

### Task Filtering & Display

- **Incomplete** hides all tasks under a completed or cancelled parent, even
  unchecked children. Select **All tasks** without a date filter to see every child.
- If another filter hides a parent but keeps a child, the plain-text fallback
  may display the child at a different indentation level.
- An explanatory line between a parent task and a child can interrupt indentation
  in Telegram. Keep nested task lines together to preserve visual grouping.

### Markdown & Indexing Edge Cases

- A due-date filter can hide a list item that starts with a Markdown link whose
  label is a single character. For example, the parser reads `- [1](url)` as an
  undated task. A longer label such as `- [12](url)` avoids this match.
- A task report scoped to a section can include a dated example task inside
  a fenced code block.
- A heading containing square brackets, such as `Plan [2027]`, may appear in
  suggestions but fail to resolve when the command runs.
- Opening and closing a triple-backtick fence on the same line can confuse
  section and checkbox detection. Put the fences on separate lines.
- A section needs a unique heading chain. Identical chains are ambiguous.
- Obsidian's index can lag after edits. Retry the command once indexing finishes.
- The suggestion picker cannot represent a literal `#` in a filename or heading.

## AI-assisted development

AI tools were used during development. The maintainer is responsible for the final
implementation and releases.

## Development

```bash
npm install
npm run dev     # esbuild in watch mode, writes main.js with an inline sourcemap
npm run build   # type check, then a production build
npm run lint    # eslint, including the Obsidian plugin rules
node note-commands.test.mjs  # offline vault and Telegram mocks
```

The build writes `main.js` to the project root. For a separate checkout, copy
`main.js`, `styles.css` and `manifest.json` to the test plugin folder. Keep the
existing settings file. Reload the plugin in **Settings → Community plugins**.

## License

[MIT](LICENSE): use it, change it, ship it, as long as the copyright notice travels with it.

It grew out of the [Obsidian sample plugin](https://github.com/obsidianmd/obsidian-sample-plugin),
which is released under 0BSD and asks for nothing in return.
