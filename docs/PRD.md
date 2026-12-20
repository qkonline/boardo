# Boardo: product requirements

Status: built and live (phases 1 to 3, plus the refinements in section 14)
Last updated: 22 October 2026
Owner: Qaisar Khan

## 1. Overview

### 1.1 What Boardo is

Boardo is a shared project board app, in the spirit of Trello. Each project gets its own board, with columns of cards, and the people working on that project are invited to it. Cards are assigned to people, carry dates, a status and any fields the project needs, and collect comments, files and a full history of what happened to them.

### 1.2 Why it exists

The owner works on several projects at the same time, each with different people, and also has a personal life to plan: exercise, groceries, checklists, habits and goals. Today the personal side lives in **Elastic**, a day planner where the order of the list is the plan (kaiserkhan.com/planner). The project side has no home.

Boardo is that home. It keeps project work shared with exactly the right people, while each person's day stays private in Elastic. The two apps talk to each other, so the project work assigned to you shows up in your day, and the time you spend on it flows back to the card.

### 1.3 Example

- Project A has a board. Person A is invited to it.
- Project B has a board. Person B is invited to it.
- The owner is in both.

In a meeting, card 1 in Project A is assigned to the owner and card 2 to Person A. In Project B, some cards go to the owner and some to Person B.

Afterwards:
- Person A sees only Project A. Person B sees only Project B. The owner sees both.
- Inside Project A's board, everyone in Project A sees all of its cards, whoever they're assigned to.
- The owner's **My cards** board lists their cards from Project A and Project B together.
- On any day a card's dates cover, it also shows in the owner's Elastic day, next to their personal tasks. Starting it there runs a timer and sets the card to In Progress.

### 1.4 Relationship to Elastic

- Boardo is a **separate product**: its own app, its own data and its own server. It lives at boardo.kaiserkhan.com, next to Elastic at elastic.kaiserkhan.com.
- Elastic stays a personal planner. Nothing personal (tasks, checklists, habits, goals, reviews) is ever shared through Boardo.
- The two connect through a secure, revocable link that each person sets up themselves. Elastic only ever sees the cards assigned to that person.
- Both apps work offline and sync when back online.
- Elastic's source is public at github.com/qkonline/elastic. The connection between the two is a contract (section 8 here, and section 5 of [ARCHITECTURE.md](ARCHITECTURE.md)). Any change to it is made on both sides together.

## 2. Users and roles

### 2.1 Accounts

- **R2.1** Anyone can create an account with their email address and sign in from any device.
- **R2.2** On first sign-in, a person gives their name. They can change it later, and their email (confirmed with a code sent to the new address), and add a profile photo, which the people in their boards see in place of their initials.
- **R2.2a** In Account, nothing applies as it's changed: a new or removed photo, the name and colour, notifications on the device and the theme wait in one save bar that names them, with Discard and Save changes. Passkeys, connected apps, the email (its own code), signing out and deleting the account are actions with their own keys.
- **R2.2a** Tapping someone's name, face or mention (in comments and descriptions, the People on a card, a card's History) shows who they are: their name (first and last), email (tap to write to them), their role in the board, and how many open cards they have there.

### 2.2 Board roles

Each board has two roles.

| | Admin | Member |
|---|---|---|
| See the board and all its cards | yes | yes |
| Create, edit, move and archive cards | yes | yes |
| Create, rename and reorder columns | yes | yes |
| Fill in and change field values on cards | yes | yes |
| Comment, add attachments | yes | yes |
| Add and remove members | yes | no |
| Make a member an admin, or an admin a member | yes | no |
| Set up fields: add, rename, reorder, remove, change type, edit dropdown values | yes | no |
| Change project settings, such as the attachment size limit | yes | no |
| Rename or delete the board | yes | no |

- **R2.3** The person who creates a board is its first admin.
- **R2.4** A board always has at least one admin. The last admin can't leave or be removed until another member is made admin, or the board is deleted.
- **R2.5** People only ever see boards they belong to. Nothing about other boards (names, cards, members) is visible to them, anywhere in the app.

### 2.3 Each person's views

- **R2.5a** Each person arranges the boards on Boards in their own order: dragging a tile (holding it first on a touch screen, so a swipe still scrolls), or Alt and an arrow key on one. It's theirs alone, kept with their account so every device shows it, and saved at once like dragging a card (offline, it waits and is sent later). New boards, and boards they join, come after the ones they've placed. Each tile is a link to its board, so it can open in a new tab.
- **R2.6b** A board's settings are in tabs, each with its own address: **Look** (name, colour, background, scrolling), **Cards** (what new cards go to and start as, the largest attachment), **People** (members, roles, invites), **Fields**, and **Leave or delete**; a side menu on a computer, a row of pills on a phone. A member sees People and Leave board (a member can only leave). Whatever is changed in Look and Cards, someone's role, or the fields' order waits in one save bar at the foot of the screen, which names each change and saves or discards them together. Inviting, removing someone, a field's own Save field, leaving and deleting are actions with their own keys. Background and scrolling are chosen from small pictures of each. Fields are put in order by dragging their grip, or with the arrow keys on it.
- **R2.6** Every person can switch between:
  - **a project board**, showing only that project's cards;
  - **My cards**, showing every card assigned to them across all their projects, visible only to them;
  - **their Elastic day** (in Elastic, once connected).

## 3. Boards and columns

- **R3.1** A board has a name and a colour. An admin can give it a background: a colour, or an image, which everyone in the board sees behind the columns and on the board's tile in the board list. Like every setting, a new background shows only once the admin presses Save; an image can be removed the same way. In the dark theme an image is dimmed by a see-through dark layer, unlike the frosted header and columns, so the board stays dark.
- **R3.1a** An admin can choose how the board scrolls (Board settings, Look, Scrolling): **Each column** (the default), where every column scrolls on its own so its name and Add a card stay in view, or **Whole page**, where columns are as long as their cards and the page scrolls, with the board's header held at the top. It's saved with the settings' save bar and everyone in the board sees it.
- **R3.2** A board has columns, like Trello's lists. Columns can be named anything, for example "Campaign 1", "Campaign 2", "Campaign 3".
- **R3.3** Columns are **independent of Status**. A column groups cards however the project likes. Each card in it has its own status.
- **R3.3a** A new board starts empty, with a short guide in place of columns: "Add a column for each stage or campaign, like Campaign 1 or Design", Add a column, and Invite people for its admin while they're alone in it. It goes once the board has a column. No starter columns (the user's choice, 1 Nov 2026).
- **R3.4** Members can add, rename, reorder and remove columns. Removing a column that still has cards asks where the cards should go, or archives them.
- **R3.4a** Removing a column shows a message with **Undo** for a few seconds, which brings the column back with the cards it had, in their order, and unarchives them if they were archived with it.
- **R3.4b** Add a column sits after the last column. Beside columns it's a slim strip as wide as a tap target, with a plus level with the columns' names and the words running down it, so it doesn't take a column's width; it opens to the full form, scrolled into view. A board with no columns shows it full width with a line explaining columns.
- **R3.4a** No two columns in a board have the same name, letter case and spaces aside. Adding or renaming one to a name in use says so and waits; the server refuses it too. A removed column's name is free again.
- **R3.5** Cards can be dragged within a column and between columns, by mouse and by touch.
- **R3.6** A board can be filtered by person and by status.
- **R3.6a** A board can be searched from a box at the right of its header, before the board's people and Activity ("Search this board"; on a phone a magnifier there that opens the box across the filters' row, with a chip showing the words while a search is on; "/" goes to it). The columns narrow to the cards with every word (R9.17), together with the filters, the words marked on each card, and when the title doesn't have them all, the line under it shows where they are ("Sara Ali: …the venue is booked…"). The box counts the cards shown. Archived cards that match never show in the columns: a line says how many and opens them in Archived with the same words. Clear clears the search and the filters; Escape clears the search. A board keeps its search and filters while the app is open, also after leaving it. A card dragged while searching or filtering lands between the cards it was dropped between.
- **R3.6b** A board's header shows who's in it: a few faces (three on a computer, two on a phone, then how many more), which open Board settings' People. An admin also has **Invite** (a + on a phone), which opens the invite form over the board, with the invites waiting and a link to everyone in the board. On a computer they sit between the board's search and Activity; on a phone, at the end of the filters' row, which makes room for them by leaving out the filter mark and showing Archived as its box and count (still read out as Archived).
- **R3.6c** The status filter has **Not completed**, kept per board on the device until it's changed or cleared. A column's options can archive its completed cards at once, with Undo.
- **R3.8** Cards and columns can be imported in bulk, by anyone in the board, from three kinds of input, told apart on their own: a **spreadsheet** saved as CSV (from Excel or Google Sheets; a card a row, with a heading row: Column, Title, Description, Start, Due, Status, People, Waits on, and any of the board's fields by name; other words for them work too, such as List, Name, Assignees, Deadline), a **Boardo board file** (R3.8c, or one downloaded before 20 Dec 2026), or **text** (a card a line; a line starting with # is a column; indented lines are the card's description; list marks are dropped). Up to 1,000 cards and 5 MB at a time.
- **R3.8a** Import (a column's options, Import cards; Board settings, Import and export) takes a file, dropped or chosen, or pasted text, then shows what it will do before anything is added: how many cards in which columns, the new columns marked, a few titles each, where cards without a column go (the column it was opened from, or a new column, Imported), what gets added to the board, and what was left out, counted (people not in the board, values the board doesn't have, dates it can't read). Columns, statuses, dropdown values and people are matched by name, letter case aside; people by email or name. Dates are read as written (2026-12-24, 24/12/2026 as this device writes dates, 24 Dec 2026). For an admin, fields, statuses and dropdown values the board is missing are added; a member's import leaves them out. Cards wait on others by the file's ids or titles. A sample spreadsheet with the board's own headings can be downloaded. Nothing is added until Import, and the message after it has Undo, which archives the cards and takes away the columns it made.
- **R3.8b** Pasting several lines into Add a card offers **Add N cards** (a card a line, list marks dropped) or **As one card**, with Undo. Over 200 lines, it points to Import.
- **R3.8c** An admin can download a board (Board settings, Import and export) as a **board file** (JSON, in names rather than ids: the board's name and colour, statuses, fields, people, and each column's cards with their values, people, what they wait on, done parts, comments and the names of attachments, not the files) or as a **spreadsheet** (CSV, a card a row, archived ones marked, readable by Excel). Imported again, a board file makes the board as it was, archived cards included; comments, done parts and attachments aren't brought back, and people only when they're in the board.
- **R3.8d** New board → **Start from a file** makes a board from a board file, a spreadsheet or text: its name and colour from the file, which can be changed, its statuses and fields as the file has them, then its columns and cards. It shows the same preview first, and opens the board once made.
- **R3.7** An admin can set what every new card in the board starts with (Board settings, Cards): someone it's assigned to, and a status. Both start as Nobody and None. Once saved, every card added after starts with them; cards already there stay as they are. A person who has left, or a status since deleted, is skipped.

## 4. Cards

### 4.1 Default fields

Every card has these fields.

| Field | Type | Notes |
|---|---|---|
| Title | one line of text | required |
| Description | longer text | optional |
| Start date | date | an admin can switch it to date and time |
| Due date | date | an admin can switch it to date and time. The card calls it Due; boards made before 31 October 2026 named it End date, and show it as Due date too |
| Status | dropdown | Not Started, In Progress, Completed, Blocked; an admin can add more values. Optional: a new card has no status until someone picks one |
| Assignees | people | one or more members of the board |
| Time spent | read-only | total timer time from everyone, through Elastic, with a breakdown per person |

- **R4.1** Title, Description, Start date, Due date, Status, Assignees and Time spent are on every card in every board.
- **R4.2** An admin can change a date field from date to date and time, and back.
- **R4.2a** Setting a due date on a card with no start date fills the start with the day before (at the due time, or 9:00, when the start has a time). A start already set is left alone. Like any change, it waits for Save.
- **R4.3** An admin can rename Status values and add new ones. The values that mean "in progress" and "completed" can be renamed but not removed, because the Elastic connection relies on them.
- **R4.4** A card can be assigned to more than one person, and anyone in the board can take someone off it (each person has a remove key, a draft until Save). Each assignee sees it in their My cards and, when its dates apply, in their Elastic day, and each can run their own timer on it.
- **R4.5** Time spent can't be edited by hand. It's the sum of all timer time logged against the card, including a timer that's running right now. Beside it, Elastic's mark opens a short explanation of what Elastic is and how its timers reach the card, with a link to open it. The card shows the Time row once time has been logged on it, or to someone who has connected Elastic; anyone else never sees an empty one.

### 4.2 Custom fields

- **R4.6** An admin can add fields to a project. Each field has a **name** and a **type**.
- **R4.7** Field types:
  - text (one line);
  - long text;
  - number;
  - date;
  - date and time;
  - dropdown, with values the admin sets;
  - checkbox;
  - person (a board member).
- **R4.8** Once a field is added, it appears on every card in that project. Members see it and change its value. Members can't add, rename, retype or remove fields.
- **R4.9** An admin can reorder fields, rename them, change dropdown values and remove fields. Removing a field asks first, since its values on every card go with it.
- **R4.9d** A Completed card stands back in its column: its background is slightly see-through with fine diagonal stripes and a pale green outline, in both themes. Its words and faces stay solid, so they can still be read.
- **R4.9c** A field being edited keeps its changes until Save field. Closing it, or opening another field, with changes not saved asks first: Save field, Discard, or Keep editing.
- **R4.9a** An admin can choose, for each custom field, to **show it on cards** (off at first). Its value then shows on every card in the board, in the row with the status: a dropdown value as its coloured chip, like the status; anything else as a grey chip with the field's name ("Budget: 300"), a person with their face, a checkbox by its name when ticked. They wrap onto more lines when the column is narrow. Empty fields show nothing.

### 4.3 Comments

- **R4.10** Members can post comments on cards.
- **R4.11** Comments support emoji, both typed from the keyboard and picked from an emoji button: about 400, in groups (Smileys, People, Hearts and signs, Work, Celebrate, Food, Nature, Travel) with a tab for each, and the ones used lately on the device first.
- **R4.12** A person can edit or delete their own comments only.
- **R4.13** Comments and descriptions take light formatting: bold, italic, strikethrough, bulleted and numbered lists, from keys over the text box or ⌘B, ⌘I, ⌘⇧X, ⌘⇧8 and ⌘⇧7. Enter carries a list on. They're kept as plain text with marks (`**bold**`, `*italic*`, `~~struck~~`, `- `, `1. `) and shown as formatting, built from elements, never HTML, so nothing harmful can be injected. Links are made clickable.
- **R4.13a** Typing **@** in a comment or description lists the board's people just above the @, narrowed as their name is typed; picking one writes "@Their Name". A mention is shown picked out, and the person hears about it in the bell (R9.13) once the comment is posted or the description saved. Typing a first name alone works too when only one person in the board has it. Mentioning someone doesn't add them to the card. Only people in the board can be mentioned.
- **R4.9b** A card's date reads as plainly as it can: "2 days overdue" (or "Overdue since 5 pm" on the day), "Due today" and "Due tomorrow" (with a time if it has one), "Due Tue" within the coming week, else "Due 4 Nov". On the card in a column, beside its calendar mark, those last two drop "Due" ("Tue", "4 Nov") so a busy card's foot stays on one line; the card window and screen readers keep the whole label. A card with only a start date still to come reads "Starts Tue"; one that has started shows its date. A finished card says when it was finished: "Done today", "Done yesterday", "Done 27 Oct". The card window's chip beside its due date says the same without "Due" ("Tomorrow", "2 days overdue"), only when it's late or close.
- **R4.13b** A card with a description shows its first words under its title, muted, at most two lines, without the formatting marks, as a hint that there's more to read. On boards and in My cards.

### 4.4 Attachments

- **R4.14** Members can add images and files to cards.
- **R4.15** Allowed formats only:
  - images: JPG, PNG, WebP, GIF;
  - PDF;
  - CSV;
  - Office documents: Word, Excel, PowerPoint.
- **R4.16** A file's type is checked from its contents, not just its name, so a renamed file of another kind is refused. CSV has no signature, so it must read as text (any encoding) and be none of the other kinds.
- **R4.17** Each file can be up to **30 MB** by default. An admin can raise the limit in project settings, up to 100 MB.
- **R4.18** Images show as thumbnails and open in a viewer. Other files download.
- **R4.19** Files are only reachable by members of the board.

### 4.5 Archiving

- **R4.20** Cards can be archived and restored. Archived cards are hidden from the board, My cards and Elastic, but kept with their history.
- **R4.20a** Archive card happens at once and shows a message with **Undo** for a few seconds, which brings the card back and opens it again. It asks first only when the card has changes not yet saved, since archiving closes it.
- **R4.20b** Changes not yet saved, and a comment being written or edited, are kept on the device as they're typed, so a reload or the app being shut doesn't lose them. Opened again, the card shows them as "Unsaved changes from earlier". Nothing reaches the board until Save. Closing the card with a comment not sent asks first: Send comment, Discard, or Keep editing. If the card is deleted meanwhile, the window shows what hadn't been saved, and a copy goes to Undone changes.
- **R4.20c** Undo after Mark done puts the card back as it was, status included, unless the status has changed since. A second tap straight after Mark done or Mark not done does nothing.
- **R4.21** An archived card can be deleted for good, by an admin or by whoever made it. Its comments, attachments and time go with it; its history stays in the project log, with an entry saying it was deleted.
- **R4.21a** Archived cards are found from an **Archived** link beside the board's filters, with their count. It opens a panel from the side, like Activity, with a search that finds them by the rules of R9.17. Each can be opened, restored, or deleted for good (R4.21). Board settings no longer lists them.

### 4.6 Dependencies

- **R4.22** Every card has a Dependencies section: the cards in the same board it waits on. Anyone in the board can add or remove them, and like every other change on a card, they're saved with Save.
- **R4.23** Each card it waits on shows its title, column and status, and a count of how many are done ("1 of 2 done"). When all are Completed it reads "Ready to start".
- **R4.24** A card also shows the cards that wait on it ("Holds up"). Tapping any of them opens that card.
- **R4.25** A card can't wait on itself, or on a card that already waits on it, however far down; those aren't offered. Adding and removing one is logged on the card.

### 4.7 The open card

- **R4.26** Opening a card shows it in a large window in the middle of the screen on a computer, and as a tall sheet on a phone, with two tabs: **Details** and **History** (its log, grouped by day).
- **R4.26a** On a phone the card reads its content first, in one column: the description (three lines, then Show more), when it's due, its people and status, Mark done, the comments; then the start date, time and other fields, attachments, dependencies, and Archive card last. Once the card is scrolled, its coloured band shrinks to the title on one line, and grows back at the top. The page is in that order itself, so Tab and a screen reader follow the screen. A computer keeps the two columns.
- **R4.27** **Nothing a person changes on a card is saved until they press Save changes.** While there are unsaved changes, a bar offers Discard and Save changes, and closing the card (or opening another one from it) asks first. Comments, attachments, Mark done and Archive happen when tapped.
- **R4.28** Values read as plain text and become editable when tapped. Status, column, people and emoji open in small balloons over the card, so nothing moves when they open.
- **R4.28b** A dropdown field picks its value the way Status does: a balloon with its values as coloured chips and None at the end. A people field lists the board's people with their faces, and Nobody. Neither has a Done key.
- **R4.28a** On a keyboard, **Enter** saves the card's changes, and with nothing to save closes it; **Escape** closes it, asking first when there are changes (Enter then saves and closes). Enter keeps its usual job in the description and comment boxes (a new line), in a field being edited (it finishes the field; the next Enter saves), in an open balloon, and on a key reached with Tab.

## 5. Status and completion

### 5.1 Parts done

- **R5.1** When a card has several assignees, **each person finishes their own part**.
- **R5.2** The card shows how many parts are done, for example "1 of 2 done".
- **R5.3** When **every** assignee has finished their part, the card's status becomes **Completed** automatically.
- **R5.4** If a part is marked not done again, or a new assignee is added to a Completed card, the status goes back to **In Progress**.
- **R5.5** Anyone in the board can still change the status by hand at any time. For someone not on the card that's all it does.
- **R5.5d** For someone on the card, picking **Completed** is the same as their **Mark done**, and moving the card off Completed the same as their **Mark not done** (since 24 October 2026; before, a status picked by hand never touched anyone's part). Alone on a card, picking Completed marks it done and the key becomes Mark not done; Mark done sets Completed. On a shared card it marks only their part, and says so: the card keeps its status until everyone has done theirs, by either key, then completes by itself.
- **R5.5a** Marking your part done shows a message with **Undo** for a few seconds. Once it's done, the card offers **Mark not done** instead. Either takes the part back (R5.4).
- **R5.5b** An admin can mark someone else's part not done (from that person's name in the card's People), but never mark it done for them.
- **R5.5c** On a card with one person, Boardo doesn't speak of their "part": marking it done completes the card (the status says so), so the card window shows only Mark not done, and hints and updates say "done" rather than "their part is done".
- **R5.5e** Alone on a card, marking it done is one line in History and Activity ("marked this card done"), its completion included.
- **R5.5f** A card that waits on cards not done yet says "Waits on 2" in its foot row, and which ones above Mark done. Marking it done doesn't ask.

### 5.2 Automation from Elastic

- **R5.6** Starting a timer on a card in Elastic sets the card's status to **In Progress**, whatever it was before.
- **R5.7** Finishing a card in Elastic marks that person's part done. That leads to Completed when it was the last part (R5.3).
- **R5.8** Every automatic change is written to the card's log, naming the person and the time.

## 6. Logs

- **R6.1** Every card keeps a log of what happened to it, with who and when. For example: "Mr. X marked this card Completed at 3:42 pm on 21 Oct 2026".
- **R6.2** Logged events include:
  - card created, archived or restored;
  - moved to another column;
  - any field changed, showing the old and new value;
  - assigned or unassigned;
  - a part marked done or not done;
  - status changed, by hand or automatically;
  - comment added;
  - attachment added or removed;
  - a card it waits on added or removed (R4.25);
  - deleted for good (R4.21);
  - time worked through Elastic (for example "worked 1h 20m").
- **R6.3** All card logs together form one **project log** for the whole board, newest first, filterable by person and by card.
- **R6.3a** The project log reads as a feed: by day; one person's changes made close together under their name once, with the time; within those, each card's changes under the card's name once, which opens it; new cards added one after another folded into one line ("added 12 cards to Marketing", their names after it). The latest 40 changes show first, and Load more brings the next 40. Its filters (person, card) are as quiet as the board's.
- **R6.4** Logs can't be edited or deleted by anyone. They are written by the server, not by people's devices, so they can be trusted.

## 7. My cards

- **R7.1** Every person has a My cards board listing every card assigned to them across all the projects they belong to.
- **R7.2** It's private: only its owner sees it, and it reveals nothing about one project to members of another.
- **R7.3** Each card shows which project it's from (project name and colour), its status and its deadline.
- **R7.4** Cards are grouped by deadline (Overdue, Today, This week, Later, No date), with a switch to group by project instead.
- **R7.4a** On a computer the groups sit side by side as columns, like a board's (Overdue, Today, This week, Later, No date; or one per board By project), scrolling sideways when they don't fit. Done cards stay below. A phone keeps one list.
- **R7.5** It isn't a copy. Opening a card opens the real card, and any change made from My cards is a change on the project board.
- **R7.6** While some boards haven't loaded, My cards says so ("Loading your boards…", or offline, that they haven't loaded on this device yet) rather than "Nothing assigned to you". Each board's tile says Loading… or Not loaded on this device yet in place of its card count.
- **R7.7** The same goes elsewhere: the bell says "Loading your updates…" (offline, "Connect to see your updates.") until they've come, Board settings says it's loading the board until it has, and a key that needs a connection says so beside it when offline ("Connect to add a passkey.", "Connect to delete it for good.").

## 8. Elastic integration

### 8.1 Connecting

- **R8.1** When the email on someone's Elastic account also has a Boardo account in at least one board, Elastic offers to show their Boardo cards, and one tap links the two. Both apps confirmed that email with a code, so it's the same person. A Boardo account with another email connects from Elastic's settings instead: Boardo asks them to sign in if needed and to approve what Elastic may do.
- **R8.2** What Elastic is allowed:
  - **see** the cards assigned to that person, with only what it needs: title, project name and colour, status, dates, and whether their part or the card is done;
  - **record** that a timer started or stopped, and that their part is done.
- **R8.3** Elastic never sees comments, attachments, custom fields, other people's cards or boards the person isn't in.
- **R8.4** The connection can be revoked at any time from Boardo's settings, and disconnected from Elastic's settings. Disconnecting ends it on every device, and Elastic doesn't offer it again on its own.
- **R8.5** The connection belongs to the Elastic account (since 23 October 2026; before, it was made on each device). Every device signed in to that account gets Projects without connecting again, and signing out of Elastic ends it on that device. Elastic's server holds the link and talks to Boardo's server directly; devices never hold Boardo's token.
- **R8.5a** A change in Boardo to a card Elastic shows (its title, dates, status, people, the board's name or colour) reaches the person's open Elastic devices within seconds.

### 8.2 The Projects section in Elastic

- **R8.6** Elastic's day shows a folding **Projects** section, like its Checklist and habits section, listing the person's project cards for that day.
- **R8.7** The section only appears if the person is in at least one board. Otherwise there's no such section.
- **R8.8** Like Elastic's other sections, it has a title bar (icon, name, how many are done). The bar folds the whole section, and inside it cards are grouped in a folding section per board, with the board's colour, name, how many are overdue and how many are done (since 4 November 2026; before, one list that folded past 3 entries). A board starts folded unless it's the only one, and what's folded stays folded on that device.
- **R8.9** Cards aren't dragged into the plan. They live in this section.
- **R8.10** Each row shows:
  - the card's title;
  - its status;
  - its deadline: Overdue, Due today, Due tomorrow, a weekday such as Wednesday for the coming week, or a date further out. A date and time deadline includes the time, for example "Due today, 5 pm".
- **R8.11** Tapping a row shows the card's details, with a link to open it in Boardo.

### 8.3 Which cards show in Elastic

- **R8.12** Only cards **assigned to that person**.
- **R8.13** Cards with **no dates at all** never show.
- **R8.14** A card shows on **every day its date range covers**, from its start date to its end date. A card with only one date shows on that day.
- **R8.15** A card whose end date has passed keeps showing on every following day as **Overdue**, whatever its status, until the person's part is done or the card is Completed.
- **R8.16** (Until 28 Oct 2026, only an In Progress card stayed as Overdue; any other status left Elastic after its days. Now every overdue card stays, under R8.15.)
- **R8.17** Once the person's part is done, or the card is Completed, it shows ticked for the rest of that day and is gone after.
- **R8.18** Archived cards never show.

### 8.4 Working on a card from Elastic

- **R8.19** Each row has a Start button. Like other tasks in Elastic, it waits until the person has started their day.
- **R8.20** Starting runs a **timer that counts up, with no limit**. There's no time's-up alert.
- **R8.21** The running card takes its place in the day like any task that's been started: it goes at the current point, shows in the ribbon of tasks at the top of the day, and pushes the rest of the plan later as time passes.
- **R8.22** Starting sets the card to **In Progress** in Boardo (R5.6).
- **R8.23** Pause stops the clock, and resuming continues it. Postpone stops it for now, keeping the time worked.
- **R8.24** Starting another task while a card runs stops the card's timer and keeps the time worked. It does **not** mark the card done. The same goes for End my day.
- **R8.25** **Done** stops the timer and marks the person's part done (R5.7). **Mark done** on a card in Projects does the same with no timer: nothing is added to the plan, and Undo takes it back for a few seconds (since 4 November 2026).
- **R8.26** All time worked is added to the card's Time spent, under the person's name, and noted in the card's log.
- **R8.27** Working offline is fine. Starts, stops and done marks are kept on the device and sent when it's back online, recorded at the time they really happened, and never counted twice.

## 9. Accounts, sync and offline

- **R9.1** Sign-in is by email. The person enters their address and gets a 6-digit code by email, which they type in. No passwords.
- **R9.1b** Someone who already has a code (asked for on another device, say) can choose "I already have a code" after typing their email, and type it without a new one being sent.
- **R9.1a** Once signed in, a person can add a passkey on each device (Face ID, Touch ID or the device's screen lock), and then sign in with it instead of a code. Boardo offers this after a sign-in with a code, but not on a new account's first sign-in, so a newcomer sees their boards first. Passkeys are listed in Account, where they can be removed.
- **R9.2** A person stays signed in on a device until they sign out.
- **R9.2a** When a different person signs in on a device, nothing of the last person's boards stays on it.
- **R9.2b** Signing out clears the device, so when changes made on it haven't reached the boards yet (made offline, say, or files still uploading), Sign out says how many and asks first: Sign out anyway, Download a backup (the changes as a file), or Stay signed in. Online, it first gives a change just made a moment to go out.
- **R9.2c** Ending a session (signing out, signing out other devices, a new email) closes its open connections on every board at once, and nothing more can be changed through one.
- **R9.3** **Offline first:** every board a person belongs to is kept on their device. They can open boards, read cards and make changes without a connection.
- **R9.3a** If the device can't save (it's out of storage, say), changes stay on screen and a banner says so, with a backup to download. Boardo keeps trying, and never reloads for an update while changes are waiting.
- **R9.4** Changes sync when the device is back online, and show up live on everyone else's devices while they're online.
- **R9.5** When two people change the same card while offline, the most recent change to each field wins. Changes to different fields both survive. Comments, attachments, time and log entries are always kept, never overwritten.
- **R9.5a** A change the board doesn't allow (made offline, say, by someone who has since stopped being an admin) is undone, and the person is told. A copy stays on the device, listed in Account under Undone changes, where its text can be copied.
- **R9.5c** A card being edited while someone else saves it: lists (people, dependencies) combine, and fields left alone take the saved version. When both changed the same text (title, description, a text field), the card says who changed it and shows their version before anything is saved: Keep mine or Keep theirs, with both to copy.
- **R9.5d** When someone's board is gone from their device (R9.7), copies of their own words that hadn't reached it (comments, card texts, drafts, the names of files waiting) are kept in Account under Undone changes, and they're told how many. Nothing else of the board stays. A device is told it was removed only when the directory confirms it.
- **R9.5e** A card deleted for good stays deleted: an edit made elsewhere meanwhile is refused, as in R9.5a.
- **R9.5b** A card added while offline to a column that someone else removed meanwhile goes to the end of the first column, never missing.
- **R9.6** Attachments added while offline are uploaded once back online.
- **R9.7** When someone is removed from a board, it disappears from their devices, including any copy kept for offline use.
- **R9.8** Boardo can be installed on a phone's home screen and works like an app. An installed copy takes a new version at a quiet moment (on coming back to it or leaving it, never while something is open), and pulling down refreshes it, as in Elastic.

### 9.1 Invites

- **R9.9** An admin invites someone by email address, choosing admin or member.
- **R9.10** The invitee gets an email with a link. They sign in or sign up with that same email address and join the board.
- **R9.10a** Opened before signing in, an invite link says who sent it and to which board ("Ann Lee invited you to Spring launch"), with the board's colour: only what the email said, never the address it went to. A link that has expired or was cancelled says so.
- **R9.10b** An invite opened while signed in with another address than it was sent to says so on Boards until it's dealt with, never showing the address: Use the other address (signs out, keeping the invite for the next sign-in) or Dismiss.
- **R9.11** People who already have an account also see pending invites when they open Boardo.
- **R9.12** Invites expire after 14 days. An admin can resend or cancel them.
- **R9.12a** Cancelling an invite, and declining one, ask first ("Their link stops working.", "Decline this invite?") with Keep beside it: neither can be taken back, since sending an invite again is limited.

### 9.2 Updates (the bell)

- **R9.13** A bell (top right on a phone, in the top bar on a computer) collects the updates meant for the person, as in Facebook. It shows a red count of those that came since it was last opened; opening it clears the count on every device. Each update shows who did it, what happened and on which card, the comment or line quoted where there is one, the board and how long ago. New ones are tinted until opened, and Mark all as read reads them all. All and Unread switch between everything and what's unread. Tapping an update opens its card. Updates are kept for 60 days.
- **R9.13b** Since 24 November 2026 the bell also says: on a shared card, that someone finished their part ("Yours is the last." to whoever is left); that a card they're on was archived; to admins, who joined; and, to anyone who has commented on a card, a later comment there. Updates past 30 a minute from one person's changes are counted and come as one line a minute later.
- **R9.14** A person gets an update when:
  - someone mentions them (R4.13a);
  - someone puts them on a card, or takes them off one;
  - on a card they're on or made: a new comment, a new status, Completed, or a new due date;
  - a card that one of theirs waits on is done, once everything it waits on is;
  - someone adds them to a board, gives them another role, or takes them out.

  Never for their own changes.
- **R9.15** Notifications: in Account, each device can turn on notifications for these updates. They arrive even with Boardo closed or the phone locked, and tapping one opens its card. On iPhone and iPad they work once Boardo is on the Home Screen, as in Elastic. Signing out turns them off on that device.

### 9.3 Search

- **R9.16** Every board a person is in can be searched at once: on Boards only (not on a board, which has its own search, R3.6a, nor My cards): on a computer from a box in the top bar ("Search all boards", Cmd-K or Ctrl-K), its results dropping below it like the bell's; on a phone from a magnifier beside the bell, which opens the box, ready to type, and the results down to the tab bar.
- **R9.17** Search follows the same rules everywhere (a board's search, search across all boards, Archived): every word typed must be found on the card; capitals, accents and punctuation don't count ("cafe" finds "Café", "email" finds "e-mail"); a word is found at the start of a word ("plan" finds "planning", "cat" doesn't find "education"), except in scripts written without spaces, found anywhere. It searches a card's title, description and comments (formatting marks aside, deleted comments never), its custom field values as they read (a dropdown's words, a person's name, a ticked box's field name, a number) and its files' names. Not status, people, column or dates, which the filters cover. Title matches come first, then files and fields, then descriptions, then comments; equal ones by the most recent activity; archived cards after the rest. It all runs on the device, so it works offline and nothing typed is sent anywhere.
- **R9.18** Results say how many cards match and in how many boards, then boards whose name matches (three at most), then the cards grouped by board, the board with the best match first (the one on screen first of all). Each card shows its title with the words marked, where the words are when the title doesn't have them all ("Sara Ali: …", "Severity: …", "File: …"), its column and status, and Archived when it is. Each board shows five, then Show more.
- **R9.19** A card opens on top and the results stay: closing it goes back to them. A board found by name opens. Open board opens that board searched for the same words. The arrow keys move through the results and Enter opens one; Escape clears what's typed, then closes. A screen reader hears how many match.
- **R9.20** Before anything is typed, search says what it looks through; with nothing found, "No cards match." A board not yet on this device isn't searched, and search says so (offline: "Connect to load it").

## 10. Platform and hosting

- **R10.1** Boardo is hosted at **boardo.kaiserkhan.com** (since 23 October 2026; before, at kaiserkhan.com/boardo, which now hands each copy over to the new address, signed in).
- **R10.2** The app is a web app served by the same Cloudflare Worker as its API, on its own address, so no other site's pages can read its storage.
- **R10.2a** Each place has its own address, so it can be bookmarked, shared and opened in a new tab, and the browser's Back and Forward move between places: Boards (`/`), My cards (`/my-cards`), Account (`/account`), a board (`/b/<board>/<its name>`), its settings (`…/settings`) and a card open on it (`…/c/<card>`). The name part is only there to read: an old one still works. The window's title names the place. A link opened while signed out is where the person lands after signing in; a board they aren't in falls back to Boards. Back with a card's changes not yet saved asks first, as closing does. Elastic's card links (`?card=`) still work and turn into the card's address.
- **R10.3** The server runs on **Cloudflare**: a Worker for the API, a database for accounts and access, one live data store per board, and file storage for attachments.
- **R10.4** Email (sign-in codes and invites) is sent through **Resend**, on its free tier.
- **R10.5** Free tiers are preferred for everything, as long as they cover the use.
- **R10.6** The source code is public on GitHub at `github.com/qkonline/boardo`, under the MIT licence.
- **R10.7** Boardo and Elastic each keep their own data. They share a domain today but nothing in either depends on that, so either can move to its own domain later.

## 11. Non-functional requirements

### 11.1 Security and privacy

- **R11.1** Access is checked on the server for every request and every live connection. Hiding things on screen is never the only protection.
- **R11.2** Sign-in codes expire after 10 minutes, allow 5 tries and work once, and an address gets 30 tries a day. Sending is rate-limited per address and per network, and every request that needs no sign-in is limited to 60 a minute from one network. The app never reveals whether an email address has an account, also when changing one's email. Boardo sends at most 35 emails a day in all (its share of a free email account it shares with other sites); once they're used, sign-in by code waits for the next day and says so.
- **R11.2a** Changing one's email signs out every other device and tells the old address. Account can sign out every other device at once.
- **R11.2b** Invite emails are limited per person and per board each day, and their subject never carries words the sender chose.
- **R11.3** Sign-in sessions and connection tokens are stored only in scrambled (hashed) form on the server.
- **R11.4** Only Boardo's own site, and Elastic for its narrow connection, may call the API. Boardo's old address may only hand its copies over, and passkeys work only on Boardo's own site. Boardo's pages can't be shown inside another site.
- **R11.5** Files are served only to board members, through short-lived links, and non-image files always download rather than open in the browser.
- **R11.6** A person can delete their account. They can't while they're the last admin of a board (R2.4).
- **R11.6a** Changing one's email and deleting the account ask the person to confirm it's them first, with a passkey the account has had for two days or a code to the email it has. Having just signed in with either counts, and it lasts 20 minutes, on that device alone.
- **R11.6b** Help, Privacy and Security pages (`/help`, `/privacy`, `/security`), linked from sign-in and Account, say how to reach whoever runs Boardo (kaiser@kaiserkhan.com), what's kept, for how long and who helps run it, and where to report a security problem (also `/.well-known/security.txt`).

### 11.2 Limits

- **R11.7** Attachments: 30 MB each by default, adjustable by an admin up to 100 MB (R4.17).
- **R11.8** The design should comfortably handle a person being in about 20 boards. More is allowed but may need later work.
- **R11.8a** One board holds at most 100,000 records and 20 MB of text; once full, it takes only changes that make nothing bigger, and refuses the rest as any refused change (R9.5a). One person can't change a board, or Boardo's records, faster than people do.
- **R11.8b** A board keeps at most 1 GB of files. One person can't ask for whole boards again and again (20 a minute). Where WebSockets didn't work and requests took over, the app tries a WebSocket again every three minutes and on coming back online, and goes back to them.
- **R11.8c** An admin can download a board (Board settings, Import and export, R3.8c): a board file of everything on it as the device has it, with the names of its attachments, not the attachments, or its cards as a spreadsheet.
- **R11.8d** Every night a copy of each board's text is kept for 14 days, so a board deleted by mistake can be put back by whoever runs Boardo. Attachments and photos aren't in it, and neither are accounts. A deleted board's copies go within 14 days too.

### 11.3 Design and wording

- **R11.9** Boardo is a sibling of Elastic: its own look, but the same principles:
  - little rounding;
  - no orange;
  - raised buttons that press down;
  - coloured icons;
  - light and dark themes;
  - phone tap targets at least 44 px.
- **R11.10** Wording is short, plain and in sentence case. No em dashes, no filler.
- **R11.10a** Text that carries meaning (times, counts, sizes, notes) uses the muted grey or darker, never the faint one, which is kept for icons and dividers; the accent as text (links, an active filter) is at least 4.5:1, and a text box's outline at least 3:1, in both themes; every key is at least 44 px to tap on a touch screen; a key or name inside a line of text gets a larger tap area without moving the line. Pickers opened by keyboard take the focus and give it back when they close; a date can be cleared by keyboard.
- **R11.10b** Text comes in ten sizes only (11, 12, 13, 14, 15, 16, 18, 20, 24 and 28 px), kept as tokens (`--fs-11` to `--fs-28` in app.css); styles use the tokens, never a size of their own.
- **R11.11** Before screens are built, two or three design directions are shown and one is chosen.
- **R11.12** It works well on a phone and on a computer.
- **R11.12a** Every control has a name a screen reader can say, on a phone too where a key shows only its icon. Rows of tabs (the card's, Board settings', the emoji groups) move with the arrow keys, Home and End, and only the chosen tab is in the Tab order.
- **R11.12b** Pressing **?** (when no text box has the keys and nothing is open) lists the keyboard shortcuts, grouped: anywhere, Boards, a card, writing. Account links to the list on computers.
- **R11.12c** Every move by dragging a card has a keyboard way and a tap way: Alt with the arrows on a card (up and down its column, across to the next), read out, with focus staying on it; and Top, Up, Down and Bottom in the card window's column balloon, at once as a drag does.
- **R11.12d** In a list that opens in a balloon the arrow keys, Home and End move through it, and Tab past either end closes it, back on the control that opened it. Each control in the card window is named with its row ("Due, Add a date"), and the window after its card. A board has a main landmark and Skip to cards. After Archive card, focus goes to the next card.
- **R11.13** Nothing a person changes anywhere in Boardo is saved automatically. Changes wait for Save, Add, Update or Comment, as in Elastic (R4.27, R3.1).

## 12. Assumptions to confirm

These are reasonable defaults, used unless the owner says otherwise.

1. A card with only one date (only a start date or only an end date) counts as a one-day range on that date (R8.14).
2. Members can create, edit, rename and reorder columns. Only admins manage fields, members, settings and the board itself (section 2.2).
3. Changing a card's status by hand doesn't change anyone's part done (R5.5).
4. Starting a card in Elastic waits for Start my day, like other tasks (R8.19).
5. My cards groups by deadline by default, with a switch to group by project (R7.4). Confirmed by the user on 1 Nov 2026.
6. The attachment limit can be raised to at most 100 MB (R4.17).

## 13. Out of scope for now

- Mentions (@name) and notifications for comments and assignments.
- Card due-date reminders from Boardo itself (Elastic's own reminders still apply to what's in a person's day).
- Automation rules like Trello's Butler, beyond the status automation described here.
- Views other than columns, such as calendar, timeline or table, in Boardo.
- Card templates, board templates, checklists inside cards.
- Guests or public boards.
- Importing from Trello.

## 14. Phases

Each phase is released live before the next starts.

1. **Accounts and boards**
   - email sign-in;
   - boards with members, admins and invites;
   - columns;
   - cards with the default fields;
   - offline use and live sync;
   - card and project logs.
2. **The rest of Boardo**
   - custom fields;
   - comments with emoji;
   - attachments;
   - My cards;
   - board filters;
   - connected apps settings.
3. **Time and the Elastic connection**
   - timers and Time spent;
   - parts done and automatic completion;
   - connecting Elastic;
   - the Projects section in Elastic.

Phases 1 to 3 went live on 22 October 2026. Refinements since, all live:
- any colour for boards and status values, from a colour wheel;
- the project log as a panel from the right; status optional and shown as a chip in each card's foot row, beside its date, with a green tick on each person whose part is done;
- filters beside the board's name; deleting archived cards (R4.21);
- passkeys (R9.1a); quiet updates and pull to refresh (R9.8);
- board backgrounds and tiles (R3.1), profile photos and changing name and email (R2.2);
- the open card redesigned (section 4.7), with Undo after Mark done (R5.5a);
- dependencies (section 4.6).

On 23 October 2026, all live:
- Elastic linked per account, on every device (R8.5, R8.5a);
- after an outside review of the code: a refused change is undone with a copy kept in Account (R9.5a), a card added offline to a removed column goes to the first column (R9.5b), a banner when the device can't save (R9.3a), and another account on the same device starts clean (R9.2a);
- a new address, boardo.kaiserkhan.com, with each copy at the old one handed over signed in (R10.1, R10.2);
- @mentions (R4.13a), the bell (R9.13, R9.14) and notifications on phones and computers (R9.15). Of three looks for the bell (a feed, grouped by board, a timeline), the user chose the feed;
- who someone is from their name or mention (R2.2a), many more emoji (R4.11), and no "your part" on one-person cards (R5.5c);
- Completed picked by hand is your Mark done (R5.5d), and what new cards start with (R3.7);
- archived cards in a searchable side panel beside the filters (R4.21a);
- a description's first words on its card (R4.13b);
- Enter to save and close a card (R4.28a), and dropdown and people fields picked like Status (R4.28b);
- custom fields shown on cards (R4.9a);
- the project log as a feed, 40 at a time (R6.3a);
- removing a column works again (it had stopped doing anything), and column names are unique (R3.4a);
- Add a column stays readable over a board background (R3.1).

On 26 October 2026, live: a board can scroll as a whole page instead of column by column (R3.1a), cards keep their full size in a long column, a sideways scroll over a column moves the board, a background image is dimmed in the dark theme (R3.1), Add a column is a slim strip beside columns (R3.4b), each place has its own address (R10.2a), each person's own order of their boards (R2.5a), board settings in tabs with one save bar (R2.6b), and search, on a board and across all of them (R3.6a, R9.16 to R9.20).

On 24 November 2026, live: drafts kept on the device and text clashes shown before saving (R4.20b, R9.5c), a person's own words kept when a board goes (R9.5d), ended sessions cut at once (R9.2c), moving cards by keyboard and by tap (R11.12c), more kinds of update in the bell (R9.13b), downloading a board (R11.8c), nightly copies of each board's text (R11.8d), confirming it's you before the email changes or the account goes (R11.6a), and the Help, Privacy and Security pages (R11.6b). Initials on pink and indigo stay white (chosen over dark). Waiting: a higher daily email limit, once Resend is on a paid plan.

On 20 December 2026, live: importing cards and columns from a spreadsheet, a board file or text, with a preview first and Undo (R3.8, R3.8a), many cards from lines pasted into Add a card (R3.8b), downloading a board as a board file or a spreadsheet (R3.8c), and a new board from a file (R3.8d).
