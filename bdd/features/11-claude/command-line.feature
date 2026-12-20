Feature: Claude's command line
  Claude works in OpenCMS through the skills' script, opencms.py, using a personal access
  token: it acts as the person who made the token, with exactly their permissions, in the
  projects they're in. Every command prints JSON; an error goes to stderr as
  {"error", "status", "details"} with exit code 1, so Claude can fix what's wrong and retry.
  What Claude does is the same as doing it in the app, so the effect shows there.

  Background:
    Given a team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And a project "Harbor Site" in team "Harbor" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Press release" with schema:
      """
      [
        { "uid": "title", "displayName": "Headline", "type": "text", "required": true },
        { "uid": "summary", "displayName": "Summary", "type": "multiline" },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text", "required": true },
          { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } }
        ] }
      ]
      """
    And "Olive Owner" has given Claude a personal access token

  Scenario: Saving the app's address and the token once, as the setup guide shows
    Given Claude's environment has no address or token
    When Claude runs `opencms.py configure --url {app} --token {token}`
    Then the command succeeds
    And the command's output contains:
      """
      { "signedInAs": { "name": "Olive Owner", "email": "olive.owner@example.com" } }
      """
    And the saved settings can be read only by their owner
    When Claude runs `opencms.py whoami`
    Then the command succeeds
    And the command's output contains:
      """
      { "email": "olive.owner@example.com" }
      """

  Scenario: Claude sees only the projects of the person whose token it has
    Given a team "Elsewhere"
    And a project "Secret Plans" in team "Elsewhere"
    When Claude runs `opencms.py projects`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "name": "Harbor Site", "slug": "harbor-site", "team": { "name": "Harbor" } }]
      """

  Scenario: Reading a content type before writing entries
    When Claude runs `opencms.py content-type "Harbor Site" press_release`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "press_release", "title": "Press release", "schema": [{ "uid": "title" }, { "uid": "summary" }, { "uid": "contacts", "type": "group" }] }
      """

  Scenario: A schema mistake comes back with the path to fix
    When Claude runs `opencms.py create-content-type "Harbor Site" '{"title": "Ticket", "schema": [{"uid": "code", "displayName": "Code", "type": "text", "options": {"format": "regex", "pattern": "(?=A)[A-Z]{3}"}}]}'`
    Then the command fails with status 400 and code "invalid_schema"
    And the command's error contains:
      """
      { "details": { "issues": [{ "path": [0, "options", "pattern"] }] } }
      """

  Scenario: Creating a draft entry and saving changes to it
    When Claude runs `opencms.py create-entry "Harbor Site" press_release -` with:
      """
      { "title": "Harbor opens", "contacts": [{ "name": "Ada Lovelace", "email": "ada@example.com" }] }
      """
    Then the command succeeds
    And the command's output "id" is remembered as "entry"
    When Claude runs `opencms.py update-entry "Harbor Site" {var:entry} '{"summary": "The harbor opens in May."}'`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/entries/{var:entry}"
    Then the response contains:
      """
      {
        "title": "Harbor opens", "workflowStage": "draft", "version": 2,
        "fields": { "title": "Harbor opens", "summary": "The harbor opens in May.", "contacts": [{ "name": "Ada Lovelace", "email": "ada@example.com" }] }
      }
      """

  Scenario: Invalid values are refused field by field
    When Claude runs `opencms.py create-entry "Harbor Site" press_release '{"title": "Harbor opens", "contacts": [{"name": "Ada", "email": "not an email"}]}'`
    Then the command fails with status 400 and code "invalid_entry"
    And the command's error names the field "contacts.0.email"

  Scenario: Listing a content type's entries
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    When Claude runs `opencms.py entries "Harbor Site" --content-type press_release`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 2 }
      """

  Scenario: Searching entries by the text in their fields
    Given "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "summary": "The new ferry pier welcomes its first boats." }
      """
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    When Claude runs `opencms.py entries "Harbor Site" --search pier`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1, "items": [{ "title": "Harbor opens", "match": { "field": "Summary", "text": "The new ferry pier welcomes its first boats." } }] }
      """

  Scenario: Reviewing and publishing an entry, which the website then shows
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And a delivery token for the "production" environment
    When Claude runs `opencms.py workflow "Harbor Site" {entry:Harbor opens} in_review`
    And Claude runs `opencms.py workflow "Harbor Site" {entry:Harbor opens} approved`
    And Claude runs `opencms.py publish "Harbor Site" {entry:Harbor opens} --env production`
    Then every command succeeds
    When the website requests "/content-types/press_release/entries/{entry:Harbor opens}"
    Then the response contains:
      """
      { "entry": { "title": "Harbor opens", "fields": { "title": "Harbor opens" } } }
      """

  Scenario: Scheduling a publish and an unpublish, then cancelling one
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the time 2 hours from now is remembered as "launch"
    And the time 48 hours from now is remembered as "end"
    When Claude runs `opencms.py schedule-publish "Harbor Site" {entry:Harbor opens} --at {var:launch} --env production`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "action": "publish", "environment": "production", "status": "scheduled", "entry": { "title": "Harbor opens" } }]
      """
    When Claude runs `opencms.py schedule-unpublish "Harbor Site" {entry:Harbor opens} --at {var:end} --env production`
    Then the command succeeds
    And the command's output "0.id" is remembered as "unpublish"
    When Claude runs `opencms.py scheduled "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "upcoming": [{ "action": "publish", "scheduledBy": { "name": "Olive Owner" } }, { "action": "unpublish" }], "recent": [] }
      """
    When Claude runs `opencms.py cancel-scheduled "Harbor Site" {var:unpublish}`
    Then the command succeeds
    And the command's output contains:
      """
      { "status": "cancelled", "action": "unpublish" }
      """
    When 2 hours go by
    And the job worker runs
    Then the entry "Harbor opens" is live in "production"
    When 46 hours go by
    And the job worker runs
    Then the entry "Harbor opens" is live in "production"
    When Claude runs `opencms.py scheduled "Harbor Site" --entry {entry:Harbor opens}`
    Then the command's output contains:
      """
      { "upcoming": [], "recent": [{ "action": "publish", "status": "done" }, { "action": "unpublish", "status": "cancelled" }] }
      """

  Scenario: Putting a release together and sending it out, now or at a time set in advance
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    And the entry "Ferry timetable" has been published to "production"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    And the time 2 hours from now is remembered as "night"
    And the time 48 hours from now is remembered as "dawn"
    When Claude runs `opencms.py create-release "Harbor Site" "Spring launch" --env production --description "Everything about the opening"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Spring launch", "description": "Everything about the opening", "environment": "production",
        "status": "open", "summary": "No entries yet", "createdBy": { "name": "Olive Owner" } }
      """
    And the command's output "id" is remembered as "release"
    When Claude runs `opencms.py update-release "Harbor Site" {var:release} --description "The harbor's opening day"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Spring launch", "description": "The harbor's opening day" }
      """
    When Claude runs `opencms.py add-to-release "Harbor Site" {var:release} {entry:Harbor opens}`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "1 to publish", "items": [{ "entry": { "title": "Harbor opens", "contentType": { "uid": "press_release" } }, "action": "publish", "state": "ok", "addedBy": { "name": "Olive Owner" } }] }
      """
    When Claude runs `opencms.py add-to-release "Harbor Site" {var:release} {entry:Ferry timetable} --unpublish`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "1 to publish, 1 to unpublish", "items": [{ "action": "publish" }, { "entry": { "title": "Ferry timetable" }, "action": "unpublish" }] }
      """
    When Claude runs `opencms.py releases "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "releases": [{ "name": "Spring launch", "environment": "production", "status": "open", "summary": "1 to publish, 1 to unpublish" }] }
      """
    When Claude runs `opencms.py release "Harbor Site" {var:release}`
    Then the command's output contains:
      """
      { "name": "Spring launch", "items": [{ "entry": { "title": "Harbor opens" }, "action": "publish" }, { "entry": { "title": "Ferry timetable" }, "action": "unpublish" }] }
      """
    When Claude runs `opencms.py add-to-release "Harbor Site" {var:release} {entry:Old news}`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "2 to publish, 1 to unpublish", "items": [{ "action": "publish" }, { "action": "unpublish" }, { "entry": { "title": "Old news" }, "action": "publish", "state": "ok" }] }
      """
    When Claude runs `opencms.py delete-entry "Harbor Site" {entry:Old news}`
    Then the command succeeds
    When Claude runs `opencms.py release "Harbor Site" {var:release}`
    Then the command's output contains:
      """
      { "items": [{ "action": "publish" }, { "action": "unpublish" }, { "entry": { "title": "Old news" }, "action": "publish", "state": "trashed" }] }
      """
    When Claude runs `opencms.py run-release "Harbor Site" {var:release}`
    Then the command fails with status 409 and code "release_problems"
    And the command's error contains:
      """
      { "error": "Nothing was released: 1 entry needs attention", "details": { "problems": [{ "title": "Old news", "message": "The entry is in the Trash" }] } }
      """
    And the entry "Harbor opens" isn't live anywhere
    When Claude runs `opencms.py remove-from-release "Harbor Site" {var:release} {entry:Old news}`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "1 to publish, 1 to unpublish", "items": [{ "entry": { "title": "Harbor opens" } }, { "entry": { "title": "Ferry timetable" } }] }
      """
    When Claude runs `opencms.py run-release "Harbor Site" {var:release}`
    Then the command succeeds
    And the command's output contains:
      """
      { "status": "released", "releasedBy": { "name": "Olive Owner" } }
      """
    And the entry "Harbor opens" is live in "production"
    And the entry "Ferry timetable" isn't live anywhere
    When Claude runs `opencms.py create-release "Harbor Site" "Night landing" --env production`
    Then the command succeeds
    And the command's output "id" is remembered as "night release"
    When Claude runs `opencms.py add-to-release "Harbor Site" {var:night release} {entry:Ferry timetable}`
    Then the command succeeds
    When Claude runs `opencms.py schedule-release "Harbor Site" {var:night release} --at {var:night}`
    Then the command succeeds
    And the command's output contains:
      """
      { "status": "scheduled", "scheduledBy": { "name": "Olive Owner" } }
      """
    When 2 hours go by
    And the job worker runs
    Then the entry "Ferry timetable" is live in "production"
    When Claude runs `opencms.py releases "Harbor Site" --entry {entry:Ferry timetable}`
    Then the command's output contains:
      """
      { "releases": [{ "name": "Night landing", "status": "released" }, { "name": "Spring launch", "status": "released" }] }
      """
    When Claude runs `opencms.py create-release "Harbor Site" "Dawn patrol" --env production`
    Then the command succeeds
    And the command's output "id" is remembered as "dawn release"
    When Claude runs `opencms.py add-to-release "Harbor Site" {var:dawn release} {entry:Harbor opens} --unpublish`
    Then the command succeeds
    When Claude runs `opencms.py schedule-release "Harbor Site" {var:dawn release} --at {var:dawn}`
    Then the command succeeds
    And the command's output contains:
      """
      { "status": "scheduled" }
      """
    When Claude runs `opencms.py unschedule-release "Harbor Site" {var:dawn release}`
    Then the command succeeds
    And the command's output contains:
      """
      { "status": "open" }
      """
    When Claude runs `opencms.py delete-release "Harbor Site" {var:dawn release}`
    Then the command succeeds
    When Claude runs `opencms.py releases "Harbor Site"`
    Then the command's output contains:
      """
      { "releases": [{ "name": "Night landing" }, { "name": "Spring launch" }] }
      """
    When Claude runs `opencms.py delete-release "Harbor Site" {var:release}`
    Then the command succeeds
    When Claude runs `opencms.py releases "Harbor Site"`
    Then the command's output contains:
      """
      { "releases": [{ "name": "Night landing" }] }
      """

  Scenario: Claude can only do what the token's owner may do
    Given "Cora Contributor" is a contributor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the entry "Harbor opens" has been approved
    And "Cora Contributor" has given Claude a personal access token
    When Claude runs `opencms.py publish "Harbor Site" {entry:Harbor opens} --env production`
    Then the command fails with status 403

  Scenario: Copying a field, with the fields inside it, as the builder does
    When Claude runs `opencms.py copy-field "Harbor Site" press_release contacts --after title`
    Then the command succeeds
    And the command's output contains:
      """
      { "field": "contacts_copy", "displayName": "Contacts (copy)", "type": "group" }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [
        { "uid": "title" },
        { "uid": "contacts_copy", "displayName": "Contacts (copy)", "multiple": true, "fields": [{ "uid": "name" }, { "uid": "email" }] },
        { "uid": "summary" },
        { "uid": "contacts" }
      ] }
      """

  Scenario: A list with Auto IDs isn't copied into another list
    Given Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR-'`
    When Claude runs `opencms.py copy-field "Harbor Site" press_release contacts --into contacts`
    Then the command fails with status 400
    And the command's error contains:
      """
      { "error": "Can't paste \"contacts\" into contacts of content type \"press_release\": a list with Auto IDs can't go inside another list or modular blocks" }
      """

  Scenario: Letting a text field hold Markdown, and turning it off again
    When Claude runs `opencms.py markdown-field "Harbor Site" press_release summary`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "summary", "options": { "markdown": true } }, { "uid": "contacts" }] }
      """
    When Claude runs `opencms.py markdown-field "Harbor Site" press_release summary --off`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response's "schema.1" has no "options"

  Scenario: Only single-line and multi-line text without a format can hold Markdown
    When Claude runs `opencms.py markdown-field "Harbor Site" press_release contacts`
    Then the command fails with status 400
    And the command's error contains:
      """
      { "error": "\"contacts\" isn't a single-line or multi-line text field of content type \"press_release\"" }
      """
    When Claude runs `opencms.py markdown-field "Harbor Site" press_release contacts.email`
    Then the command fails with status 400 and code "invalid_schema"

  Scenario: Making a field unique, and not unique again
    When Claude runs `opencms.py unique-field "Harbor Site" press_release title`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title", "unique": true }, { "uid": "summary" }, { "uid": "contacts" }] }
      """
    When Claude runs `opencms.py unique-field "Harbor Site" press_release title --off`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response's "schema.0" has no "unique"

  Scenario: Only a top-level text or number field can be unique, and only while no entries share its value
    When Claude runs `opencms.py unique-field "Harbor Site" press_release contacts`
    Then the command fails with status 400
    And the command's error contains:
      """
      { "error": "\"contacts\" isn't a top-level single-line text or number field of content type \"press_release\"" }
      """
    Given "Olive Owner" has created a "Press release" entry titled "Launch"
    And "Olive Owner" has created a "Press release" entry titled "launch"
    When Claude runs `opencms.py unique-field "Harbor Site" press_release title`
    Then the command fails with status 409 and code "duplicate_values"

  Scenario: Numbering a list's items with Auto IDs, with parents and children
    Given "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Launch", "contacts": [{ "name": "Ada" }, { "name": "Grace" }] }
      """
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR-' --digits 3 --parent --children`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "summary" }, { "uid": "contacts", "fields": [
        { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "PR-", "digits": 3, "start": 1, "recount": "manual" } },
        { "uid": "parent", "displayName": "Parent ID", "type": "parent_id" },
        { "uid": "children", "displayName": "Child IDs", "type": "child_ids" },
        { "uid": "name" },
        { "uid": "email" }
      ] }] }
      """
    And the list "contacts" of the entry "Launch" holds:
      | id     | name  |
      | PR-001 | Ada   |
      | PR-002 | Grace |
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR-' --start 10 --recount automatic`
    Then the command fails with status 409 and code "breaking_changes"

  Scenario: Child IDs added to a list that has a Parent ID go right after it
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR-' --parent`
    Then the command succeeds
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR-' --children`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "summary" }, { "uid": "contacts", "fields": [
        { "uid": "id", "type": "auto_id" },
        { "uid": "parent", "type": "parent_id" },
        { "uid": "children", "type": "child_ids" },
        { "uid": "name" },
        { "uid": "email" }
      ] }] }
      """

  Scenario: An Auto ID needs a list of groups and a prefix of plain characters
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release title --prefix 'PR-'`
    Then the command fails with status 400
    And the command's error contains:
      """
      { "error": "\"title\" isn't a list of groups of content type \"press_release\"" }
      """
    When Claude runs `opencms.py auto-id-field "Harbor Site" press_release contacts --prefix 'PR#'`
    Then the command fails with status 400 and code "invalid_schema"

  Scenario: Recounting a list's IDs, closing the gaps or by list order
    Given the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "tasks", "displayName": "Tasks", "type": "group", "multiple": true, "fields": [
          { "uid": "id", "displayName": "ID", "type": "auto_id", "options": { "prefix": "CAD-" } },
          { "uid": "name", "displayName": "Name", "type": "text" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Harbor", "tasks": [{ "id": "CAD-5", "name": "a" }, { "id": "CAD-2", "name": "b" }] }
      """
    When Claude runs `opencms.py recount-ids "Harbor Site" {entry:Harbor} tasks`
    Then the command succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-2 | a    |
      | CAD-1 | b    |
    When Claude runs `opencms.py recount-ids "Harbor Site" {entry:Harbor} tasks --mode order`
    Then the command succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-1 | a    |
      | CAD-2 | b    |
    And the latest version in the history of the entry "Harbor" is "ids_recounted"
    When Claude runs `opencms.py recount-ids "Harbor Site" {entry:Harbor} title`
    Then the command fails with status 400

  Scenario: Reading a spreadsheet into a table field, and exporting it again
    Given the project has a content type "Budget plan" with fields:
      | uid    | name   | type  | required |
      | title  | Title  | text  | yes      |
      | budget | Budget | table |          |
    And "Olive Owner" has created a "Budget plan" entry titled "Q4"
    And a file "costs.csv" on Claude's computer containing:
      """
      Item,"Cost, EUR"
      Rent,"1,200"
      Food,50
      """
    When Claude runs `opencms.py read-spreadsheet "Harbor Site" costs.csv`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "rows": [["Item", "Cost, EUR"], ["Rent", "1,200"], ["Food", "50"]], "rowCount": 3 }]
      """
    When Claude runs `opencms.py import-table "Harbor Site" {entry:Q4} budget costs.csv`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/entries/{entry:Q4}"
    Then the response contains:
      """
      { "fields": { "budget": { "header": ["Item", "Cost, EUR"], "rows": [["Rent", "1,200"], ["Food", "50"]] } } }
      """
    When Claude runs `opencms.py export-table "Harbor Site" {entry:Q4} budget --out .`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Q4 - Budget.xlsx", "columns": ["Item", "Cost, EUR"], "rows": 2 }
      """
    And the spreadsheet Claude saved has the rows:
      | Item | Cost, EUR |
      | Rent | 1,200     |
      | Food | 50        |

  Scenario: Exporting entries to a spreadsheet, a row each
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the entry "Harbor opens" has been approved
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    When Claude runs `opencms.py export-entries "Harbor Site" press_release --columns title --stage approved --format csv --out .`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Press release.csv", "entries": 1, "columns": ["Headline"] }
      """
    And the spreadsheet Claude saved has the rows:
      | Headline     |
      | Harbor opens |

  Scenario: Importing entries from a spreadsheet, after a preview
    Given a file "releases.csv" on Claude's computer containing:
      """
      Headline,Contacts › Name,Contacts › Email
      Ferry timetable,"Ada
      Bo","ada@harbor.org
      bo@harbor.org"
      Night market,Cy,not-an-email
      """
    When Claude runs `opencms.py import-entries "Harbor Site" press_release releases.csv --preview`
    Then the command succeeds
    And the command's output contains:
      """
      { "counts": { "rows": 2, "create": 2, "update": 0, "problems": 1 }, "rows": [
        { "row": 2, "action": "create", "title": "Ferry timetable", "problems": [] },
        { "row": 3, "action": "create", "title": "Night market", "problems": [{ "column": "Contacts › Email", "message": "Enter a valid email address" }] }
      ] }
      """
    When Claude runs `opencms.py import-entries "Harbor Site" press_release releases.csv`
    Then the command fails with status 400 and code "import_problems"
    When Claude runs `opencms.py import-entries "Harbor Site" press_release releases.csv --skip-problems`
    Then the command succeeds
    And the command's output contains:
      """
      { "created": 1, "updated": 0, "skipped": 1 }
      """
    And the command's output "rows.0.id" is remembered as "ferry"
    When "Olive Owner" sends GET "/api/projects/{project}/entries/{var:ferry}"
    Then the response contains:
      """
      { "title": "Ferry timetable", "workflowStage": "draft", "fields": { "contacts": [{ "name": "Ada", "email": "ada@harbor.org" }, { "name": "Bo", "email": "bo@harbor.org" }] } }
      """

  Scenario: Updating entries from a spreadsheet by their Entry ID
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude runs `opencms.py export-entries "Harbor Site" press_release --columns '$id,title' --format csv --out .`
    Then the command succeeds
    When Claude runs `opencms.py import-entries "Harbor Site" press_release "Press release.csv" --update`
    Then the command succeeds
    And the command's output contains:
      """
      { "created": 0, "updated": 1, "skipped": 0 }
      """

  Scenario: Adding someone from the organization to a team and changing their role
    Given a user "Pat Person"
    When Claude runs `opencms.py add-team-member Harbor pat.person@example.com`
    Then the command succeeds
    When Claude runs `opencms.py set-team-role Harbor "Pat Person" team_admin`
    Then the command succeeds
    And in the app, "Pat Person" is a team admin of "Harbor"

  Scenario: Changing what a role may do, and limiting it to some content types
    When Claude runs `opencms.py set-role "Harbor Site" editor --revoke entries.delete.any --grant templates.manage`
    Then the command succeeds
    And the command's output contains:
      """
      { "role": "editor", "name": "Editor" }
      """
    And in the app, the "editor" role may not "entries.delete.any"
    And in the app, the "editor" role may "templates.manage"
    When Claude runs `opencms.py limit-role "Harbor Site" Editor press_release`
    Then the command succeeds
    And in the app, the "editor" role's entries are limited to "press_release"
    And in the app, the "editor" role may "templates.manage"
    When Claude runs `opencms.py limit-role "Harbor Site" editor --none`
    Then in the app, the "editor" role's entries are limited to "none"
    When Claude runs `opencms.py limit-role "Harbor Site" editor --all`
    Then in the app, the "editor" role's entries are limited to "all"
    When Claude runs `opencms.py set-role "Harbor Site" editor --reset`
    Then the command succeeds
    And in the app, the "editor" role may "entries.delete.any"
    And in the app, the "editor" role may not "templates.manage"

  Scenario: Owner-only permissions and the owner role stay out of reach
    When Claude runs `opencms.py set-role "Harbor Site" admin --grant project.delete`
    Then the command fails with status 400
    When Claude runs `opencms.py set-role "Harbor Site" owner --revoke entries.read`
    Then the command fails with status 400
    When Claude runs `opencms.py set-role "Harbor Site" Wizard --grant entries.read`
    Then the command fails with status 404

  Scenario: Making a custom role and giving it to someone on the team
    Given "Pat Person" is a team member of "Harbor"
    When Claude runs `opencms.py create-role "Harbor Site" "Legal reviewer" --from editor`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Legal reviewer", "custom": true }
      """
    When Claude runs `opencms.py add-project-member "Harbor Site" pat.person@example.com --role "Legal reviewer"`
    Then the command succeeds
    And in the app, "Pat Person" holds the project role "Legal reviewer"
    When Claude runs `opencms.py rename-role "Harbor Site" "Legal reviewer" "Counsel"`
    Then the command succeeds
    And in the app, "Pat Person" holds the project role "Counsel"
    When Claude runs `opencms.py delete-role "Harbor Site" Counsel`
    Then the command fails with status 409 and code "role_in_use"
    When Claude runs `opencms.py set-project-role "Harbor Site" "Pat Person" author`
    Then the command succeeds
    And in the app, "Pat Person" holds the project role "Author"
    When Claude runs `opencms.py delete-role "Harbor Site" Counsel`
    Then the command succeeds
    When Claude runs `opencms.py remove-project-member "Harbor Site" "Pat Person"`
    Then the command succeeds
    And in the app, "Pat Person" is a team member of "Harbor"

  Scenario: Claude checks what the token's owner may do in a project
    When Claude runs `opencms.py my-access "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "role": "owner", "roleName": "Owner", "contentTypes": null }
      """

  Scenario: Adding a project's languages and changing what they fall back to
    When Claude runs `opencms.py add-language "Harbor Site" fr-fr French`
    Then the command succeeds
    When Claude runs `opencms.py add-language "Harbor Site" fr-ca "Canadian French" --fallback fr-fr`
    Then the command succeeds
    And the project's languages are:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | Canadian French | fr-fr    |
    When Claude runs `opencms.py set-language "Harbor Site" fr-ca --name Québécois --no-fallback`
    Then the command succeeds
    And the project's languages are:
      | code  | name      | fallback |
      | en-us | English   |          |
      | fr-fr | French    |          |
      | fr-ca | Québécois |          |
    When Claude runs `opencms.py add-language "Harbor Site" fr-fr Français`
    Then the command fails with status 409
    When Claude runs `opencms.py add-language "Harbor Site" de-de German --fallback it-it`
    Then the command fails with status 400 and code "invalid_locales"

  Scenario: Removing a language only once it's confirmed, as its translations go with it
    Given the project has a content type "Notice" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And "Olive Owner" has created a "Notice" entry titled "Closed today"
    And the entry "Closed today" has been translated to "fr-fr":
      """
      { "title": "Fermé aujourd'hui" }
      """
    When Claude runs `opencms.py remove-language "Harbor Site" fr-fr`
    Then the command succeeds
    And the command's output contains:
      """
      { "removed": false, "language": { "code": "fr-fr", "name": "French" } }
      """
    And the entry "Closed today" has the "fr-fr" translation:
      """
      { "title": "Fermé aujourd'hui" }
      """
    When Claude runs `opencms.py remove-language "Harbor Site" fr-fr --confirm de-de`
    Then the command fails with status 400
    When Claude runs `opencms.py remove-language "Harbor Site" fr-fr --confirm fr-fr`
    Then the command succeeds
    And the command's output contains:
      """
      { "removed": true }
      """
    And the entry "Closed today" has no "fr-fr" translation
    And the project's languages are:
      | code  | name    | fallback |
      | en-us | English |          |
    When Claude runs `opencms.py remove-language "Harbor Site" en-us --confirm en-us`
    Then the command fails with status 400

  Scenario: Creating a project in a team named as people know it
    When Claude runs `opencms.py create-project Harbor "Harbor Intranet"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Harbor Intranet", "slug": "harbor-intranet" }
      """

  Scenario: Changing a global field, which the content types using it get too
    When Claude runs `opencms.py create-global-field "Harbor Site" '{"title": "Address", "schema": [{"uid": "street", "displayName": "Street", "type": "text"}]}'`
    Then the command succeeds
    When Claude runs `opencms.py update-global-field "Harbor Site" address '{"schema": [{"uid": "street", "displayName": "Street", "type": "text"}, {"uid": "city", "displayName": "City", "type": "text"}]}'`
    Then the command succeeds
    When Claude runs `opencms.py global-field "Harbor Site" address`
    Then the command's output contains:
      """
      { "version": 2, "schema": [{ "uid": "street" }, { "uid": "city" }] }
      """

  Scenario: Making a reusable block, offering it in a content type and updating it there
    Given the project has a content type "Story" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
        ] }
      ]
      """
    When Claude runs `opencms.py create-reusable-block "Harbor Site" '{"title": "Media panel", "fields": [{"uid": "caption", "displayName": "Caption", "type": "text"}]}'`
    Then the command succeeds
    When Claude runs `opencms.py add-reusable-block "Harbor Site" story body media_panel`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2, "schema": [{ "uid": "title" }, { "uid": "body", "blocks": [{ "uid": "quote" }, { "uid": "media_panel", "displayName": "Media panel", "source": { "uid": "media_panel", "version": 1 } }] }] }
      """
    When Claude runs `opencms.py update-reusable-block "Harbor Site" media_panel '{"fields": [{"uid": "caption", "displayName": "Caption", "type": "text"}, {"uid": "credit", "displayName": "Credit", "type": "text"}]}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2 }
      """
    When Claude runs `opencms.py reusable-block-updates "Harbor Site" media_panel`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2, "contentTypes": [{ "uid": "story", "changes": [{ "path": "Body › Media panel › Credit", "message": "Added", "breaking": false }] }] }
      """
    When Claude runs `opencms.py apply-reusable-block "Harbor Site" media_panel`
    Then the command succeeds
    And the command's output contains:
      """
      { "updated": [{ "uid": "story", "version": 3 }] }
      """
    When Claude runs `opencms.py reusable-block "Harbor Site" media_panel`
    Then the command's output contains:
      """
      { "version": 2, "usedBy": [{ "uid": "story", "uses": [{ "label": "Body › Media panel", "version": 2 }] }] }
      """

  Scenario: Adding a blueprint by its title
    When Claude runs `opencms.py blueprints "Harbor Site"`
    Then the command succeeds
    And the command's output "0.title" is remembered as "first blueprint"
    When Claude runs `opencms.py install-blueprint "Harbor Site" "{var:first blueprint}"`
    Then the command succeeds
    And the command's output contains:
      """
      { "kind": "content_type" }
      """
    When Claude runs `opencms.py install-blueprint "Harbor Site" "No such blueprint"`
    Then the command fails with status 404

  Scenario: Looking through an entry's history and restoring an earlier version
    Given "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "summary": "First draft" }
      """
    And 11 minutes go by before the next save
    And "Olive Owner" saves the entry "Harbor opens" with:
      """
      { "title": "Harbor opens", "summary": "Second draft" }
      """
    When Claude runs `opencms.py history "Harbor Site" {entry:Harbor opens}`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "version": 2 }, { "version": 1 }]
      """
    When Claude runs `opencms.py entry-version "Harbor Site" {entry:Harbor opens} 1`
    Then the command's output contains:
      """
      { "version": 1, "fields": { "summary": "First draft" } }
      """
    When Claude runs `opencms.py compare-versions "Harbor Site" {entry:Harbor opens} 1`
    Then the command succeeds
    And the command's output contains:
      """
      {
        "from": { "version": 1 }, "to": { "version": 2, "current": true },
        "changes": [{ "path": "summary", "label": "Summary", "kind": "changed", "before": "First draft", "after": "Second draft" }]
      }
      """
    When Claude runs `opencms.py compare-versions "Harbor Site" {entry:Harbor opens} 2 --to 1`
    Then the command's output contains:
      """
      { "from": { "version": 2 }, "to": { "version": 1 }, "changes": [{ "kind": "changed", "before": "Second draft", "after": "First draft" }] }
      """
    When Claude runs `opencms.py restore "Harbor Site" {entry:Harbor opens} 1`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 3, "fields": { "summary": "First draft" } }
      """

  Scenario: Deleting an entry, and removing a translation
    Given the project has a content type "Notice" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And "Olive Owner" has created a "Notice" entry titled "Closed today"
    And the entry "Closed today" has been translated to "fr-fr":
      """
      { "title": "Fermé aujourd'hui" }
      """
    When Claude runs `opencms.py remove-translation "Harbor Site" {entry:Closed today} fr-fr`
    Then the command succeeds
    And the entry "Closed today" has no "fr-fr" translation
    When Claude runs `opencms.py delete-entry "Harbor Site" {entry:Closed today}`
    Then the command succeeds
    And the command's output contains:
      """
      { "title": "Closed today" }
      """
    When "Olive Owner" opens the entry "Closed today"
    Then the request is refused with status 404

  Scenario: Deleting an entry puts it in the Trash, where it can be restored or deleted forever
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    When Claude runs `opencms.py delete-entry "Harbor Site" {entry:Harbor opens}`
    Then the command succeeds
    And the command's output contains:
      """
      { "trashed": "{entry:Harbor opens}", "title": "Harbor opens" }
      """
    When Claude runs `opencms.py trash "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1, "items": [{ "title": "Harbor opens", "contentType": { "uid": "press_release" }, "deletedBy": { "name": "Olive Owner" } }] }
      """
    When Claude runs `opencms.py restore-entry "Harbor Site" {entry:Harbor opens}`
    Then the command succeeds
    And the entry "Harbor opens" has the stage "draft"
    When Claude runs `opencms.py delete-entry "Harbor Site" {entry:Harbor opens} --forever`
    Then the command succeeds
    And the command's output contains:
      """
      { "deleted": "{entry:Harbor opens}", "title": "Harbor opens" }
      """
    And the entry "Harbor opens" is gone for good
    Given "Olive Owner" has deleted the entry "Old news"
    When Claude runs `opencms.py empty-trash "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "deleted": 1 }
      """
    And the entry "Old news" is gone for good

  Scenario: Doing one thing to many entries at once, picked by id or by filters
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    When Claude runs `opencms.py bulk "Harbor Site" submit --ids {entry:Harbor opens},{entry:Old news}`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "2 submitted for review", "results": [{ "title": "Harbor opens", "ok": true }, { "title": "Old news", "ok": true }] }
      """
    And the entry "Harbor opens" has the stage "in review"
    When Claude runs `opencms.py bulk "Harbor Site" publish --content-type press_release --stage in_review --env production,staging`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "2 published" }
      """
    And the entry "Old news" is live in "production, staging"
    When Claude runs `opencms.py bulk "Harbor Site" approve --ids {entry:Harbor opens} --mine`
    Then the command fails with status 400
    When Claude runs `opencms.py bulk "Harbor Site" trash --content-type press_release --mine`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "2 moved to the Trash" }
      """
    When Claude runs `opencms.py bulk "Harbor Site" restore --content-type press_release`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "2 restored" }
      """
    And the entry "Old news" has the stage "draft"

  Scenario: A bulk action reports the entries it skipped, and why
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    When Claude runs `opencms.py bulk "Harbor Site" return-to-draft --ids {entry:Harbor opens},{entry:Old news}`
    Then the command succeeds
    And the command's output contains:
      """
      {
        "summary": "0 returned to draft, 2 skipped",
        "results": [
          { "title": "Harbor opens", "ok": false, "error": { "code": "invalid_move", "message": "An entry can't move from Draft to Draft" } },
          { "title": "Old news", "ok": false, "error": { "code": "invalid_move" } }
        ]
      }
      """

  Scenario: Deleting content types and global fields that nothing needs any more
    Given the project has a content type "Notice" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude runs `opencms.py delete-content-type "Harbor Site" press_release`
    Then the command fails with status 409 and code "has_entries"
    When Claude runs `opencms.py content-type-history "Harbor Site" notice`
    Then the command's output contains:
      """
      [{ "version": 1 }]
      """
    When Claude runs `opencms.py delete-content-type "Harbor Site" notice`
    Then the command succeeds
    When Claude runs `opencms.py create-global-field "Harbor Site" '{"title": "Address", "schema": [{"uid": "street", "displayName": "Street", "type": "text"}]}'`
    And Claude runs `opencms.py delete-global-field "Harbor Site" address`
    Then the command succeeds
    When Claude runs `opencms.py global-fields "Harbor Site"`
    Then the command's output contains:
      """
      []
      """

  Scenario: Finding an entry's exports and saving one again
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" exports the entry "Harbor opens" as PDF
    And the job worker runs
    When Claude runs `opencms.py exports "Harbor Site" {entry:Harbor opens}`
    Then the command succeeds
    And the command's output "0.id" is remembered as "export"
    And the command's output contains:
      """
      [{ "format": "pdf", "status": "done" }]
      """
    When Claude runs `opencms.py download-export "Harbor Site" {var:export} --out {folder}`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Harbor opens - Default.pdf" }
      """
    And Claude's folder has the file "Harbor opens - Default.pdf"

  Scenario: Finding, describing, resizing, replacing and deleting the project's files
    Given "Olive Owner" has uploaded the file "harbor.png", 400 by 300 pixels
    When Claude runs `opencms.py assets "Harbor Site" --kind image`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1, "items": [{ "filename": "harbor.png", "width": 400, "height": 300, "version": 1 }] }
      """
    When Claude runs `opencms.py update-asset "Harbor Site" harbor.png --title "Harbor at dawn" --alt "Boats in the harbor at sunrise"`
    Then the command succeeds
    And the command's output contains:
      """
      { "title": "Harbor at dawn", "alt": "Boats in the harbor at sunrise" }
      """
    When Claude runs `opencms.py download-asset "Harbor Site" "Harbor at dawn" --width 100 --out {folder}`
    Then the command succeeds
    And the image "harbor.png" Claude saved is 100 by 75 pixels
    Given an image "dusk.png" of 200 by 100 pixels on Claude's computer
    When Claude runs `opencms.py replace-asset "Harbor Site" "Harbor at dawn" {folder}/dusk.png`
    Then the command succeeds
    And the command's output contains:
      """
      { "title": "Harbor at dawn", "width": 200, "height": 100, "version": 2 }
      """
    When Claude runs `opencms.py delete-asset "Harbor Site" "Harbor at dawn"`
    Then the command succeeds
    When Claude runs `opencms.py assets "Harbor Site"`
    Then the command's output contains:
      """
      { "total": 0 }
      """

  Scenario: Sorting the project's files into folders
    Given "Olive Owner" has uploaded the file "harbor.png"
    And "Olive Owner" has uploaded the file "pier.png"
    And an image "logo.png" of 20 by 20 pixels on Claude's computer
    When Claude runs `opencms.py create-folder "Harbor Site" Photos`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Photos", "assets": 0 }
      """
    When Claude runs `opencms.py create-folder "Harbor Site" Logos`
    And Claude runs `opencms.py upload "Harbor Site" {folder}/logo.png --folder Logos`
    Then the command succeeds
    When Claude runs `opencms.py move-assets "Harbor Site" harbor.png pier.png --folder photos`
    Then the command succeeds
    And the command's output contains:
      """
      { "moved": 2 }
      """
    When Claude runs `opencms.py folders "Harbor Site"`
    Then the command's output contains:
      """
      { "unfiled": 0, "items": [{ "name": "Logos", "assets": 1 }, { "name": "Photos", "assets": 2 }] }
      """
    When Claude runs `opencms.py assets "Harbor Site" --folder Logos`
    Then the command's output contains:
      """
      { "total": 1, "items": [{ "filename": "logo.png" }] }
      """
    When Claude runs `opencms.py delete-folder "Harbor Site" Photos`
    Then the command fails with status 409 and code "folder_not_empty"
    And the command's error contains:
      """
      { "error": "“Photos” still holds 2 files. Move or delete its 2 files first." }
      """
    When Claude runs `opencms.py move-assets "Harbor Site" harbor.png pier.png --no-folder`
    And Claude runs `opencms.py rename-folder "Harbor Site" Photos "Harbor photos"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Harbor photos", "assets": 0 }
      """
    When Claude runs `opencms.py delete-folder "Harbor Site" "Harbor photos"`
    Then the command succeeds
    When Claude runs `opencms.py assets "Harbor Site" --folder none`
    Then the command's output contains:
      """
      { "total": 2 }
      """

  Scenario: Reading, changing and deleting a document template
    Given the project has a document template "Press kit" for "Press release"
    When Claude runs `opencms.py template "Harbor Site" "Press kit"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Press kit", "kind": "blocks", "contentTypeUid": "press_release", "version": 1 }
      """
    When Claude runs `opencms.py update-template "Harbor Site" "Press kit" '{"name": "Media kit", "page": {"size": "Letter", "margins": {"top": 20, "right": 20, "bottom": 20, "left": 20}, "header": {"left": "", "right": ""}, "footer": {"left": "", "right": "Page {{$page}}"}}}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Media kit", "version": 2, "page": { "size": "Letter" } }
      """
    When Claude runs `opencms.py delete-template "Harbor Site" "Media kit"`
    Then the command succeeds
    When Claude runs `opencms.py templates "Harbor Site"`
    Then the command's output contains:
      """
      []
      """

  Scenario: Removing a field from a content type and from the templates that print it
    Given the project has a document template "Press kit" for "Press release" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "heading", "level": 2, "text": "Summary" }, { "type": "text", "text": "{{summary}}" }]
      """
    And "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "summary": "The harbor opens in May." }
      """
    When Claude runs `opencms.py update-content-type "Harbor Site" press_release '{"schema": [{"uid": "title", "displayName": "Headline", "type": "text", "required": true}]}'`
    Then the command fails with status 409 and code "breaking_changes"
    And the command's error contains:
      """
      { "details": { "templateFields": [{ "field": ["summary"], "path": "Summary", "entriesWithValue": 1, "templates": [{ "name": "Press kit" }] }] } }
      """
    When Claude runs `opencms.py update-content-type "Harbor Site" press_release '{"schema": [{"uid": "title", "displayName": "Headline", "type": "text", "required": true}]}' --acknowledge --remove-from-templates`
    Then the command succeeds
    When Claude runs `opencms.py template "Harbor Site" "Press kit"`
    Then the command's output contains:
      """
      { "version": 3, "layout": [{ "type": "heading", "text": "{{title}}" }] }
      """

  Scenario: Saving block options as a group, using it in a content type's steps and updating the fields chosen
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "intro", "displayName": "Introduction", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "quote", "displayName": "Quote", "type": "text" }] }
        ] },
        { "uid": "findings", "displayName": "Findings", "type": "blocks", "blocks": [
          { "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
        ] }
      ]
      """
    When Claude runs `opencms.py create-block-group "Harbor Site" '{"title": "Content blocks", "contentType": "report", "blocks": [{"uid": "text", "displayName": "Text", "type": "group", "fields": [{"uid": "body", "displayName": "Body", "type": "multiline"}]}]}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "content_blocks", "version": 1, "contentType": "report" }
      """
    When Claude runs `opencms.py use-block-group "Harbor Site" report intro content_blocks`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2, "schema": [{ "uid": "title" }, { "uid": "intro", "group": { "uid": "content_blocks", "version": 1 }, "blocks": [{ "uid": "text", "fromGroup": true }, { "uid": "quote" }] }, { "uid": "findings" }] }
      """
    When Claude runs `opencms.py use-block-group "Harbor Site" report findings content_blocks`
    Then the command succeeds
    When Claude runs `opencms.py update-block-group "Harbor Site" content_blocks '{"blocks": [{"uid": "text", "displayName": "Text", "type": "group", "fields": [{"uid": "body", "displayName": "Body", "type": "multiline"}]}, {"uid": "diagram", "displayName": "Diagram", "type": "group", "fields": [{"uid": "diagram", "displayName": "Diagram", "type": "diagram"}]}]}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2 }
      """
    When Claude runs `opencms.py block-group-updates "Harbor Site" content_blocks`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 2, "contentTypes": [{ "uid": "report", "fields": [{ "label": "Introduction", "version": 1 }, { "label": "Findings", "version": 1 }], "changes": [{ "path": "Introduction", "message": "Block type \"Diagram\" added", "breaking": false }, { "path": "Findings", "breaking": false }] }] }
      """
    When Claude runs `opencms.py apply-block-group "Harbor Site" content_blocks --fields report.findings`
    Then the command succeeds
    And the command's output contains:
      """
      { "updated": [{ "uid": "report", "version": 4, "fields": ["Findings"] }] }
      """
    When Claude runs `opencms.py block-group "Harbor Site" content_blocks`
    Then the command's output contains:
      """
      { "version": 2, "usedBy": [{ "uid": "report", "uses": [{ "label": "Introduction", "version": 1, "localBlocks": ["Quote"] }, { "label": "Findings", "version": 2, "localBlocks": ["Note"] }] }] }
      """
    When Claude runs `opencms.py detach-block-group "Harbor Site" report intro`
    Then the command succeeds
    And the command's output contains:
      """
      { "version": 5, "schema": [{ "uid": "title" }, { "uid": "intro", "blocks": [{ "uid": "text" }, { "uid": "quote" }] }, { "uid": "findings" }] }
      """
    When Claude runs `opencms.py block-groups "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "uid": "content_blocks", "title": "Content blocks", "contentType": "report", "blockCount": 2 }]
      """

  Scenario: Removing fields from the templates when updating to a reusable block's version or saving a global field
    Given the project has a reusable block "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "text" }, { "uid": "author", "displayName": "Author", "type": "text" }]
      """
    And the project has a content type "Story" with the reusable block "Quote" as a block type
    And the project has a document template "Story kit" for "Story" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "repeat", "path": "body", "alias": "b", "children": [{ "type": "text", "text": "{{b.text}}" }, { "type": "text", "text": "{{b.author}}" }] }]
      """
    And "Olive Owner" has created a "Story" entry with:
      """
      { "title": "Launch", "body": [{ "_block": "quote", "text": "We did it", "author": "Ann" }] }
      """
    And "Olive Owner" has saved the reusable block "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "text" }]
      """
    And the project has a global field "Contact" with schema:
      """
      [{ "uid": "name", "displayName": "Name", "type": "text" }, { "uid": "phone", "displayName": "Phone", "type": "text" }]
      """
    And the project has a content type "Person" with schema:
      """
      [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }, { "uid": "contact", "displayName": "Contact", "type": "global_field", "globalFieldUid": "contact" }]
      """
    And the project has a document template "Card" for "Person" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "text", "text": "{{contact.name}}" }, { "type": "text", "text": "{{contact.phone}}" }]
      """
    And "Olive Owner" has created a "Person" entry with:
      """
      { "title": "Ann", "contact": { "name": "Ann Lee", "phone": "555 0100" } }
      """
    When Claude runs `opencms.py apply-reusable-block "Harbor Site" quote`
    Then the command fails with status 409 and code "breaking_changes"
    And the command's error contains:
      """
      { "details": { "templateFields": [{ "contentType": { "uid": "story" }, "field": ["body", "quote", "author"], "path": "Story › Body › Quote › Author", "entriesWithValue": 1, "templates": [{ "name": "Story kit" }] }] } }
      """
    When Claude runs `opencms.py apply-reusable-block "Harbor Site" quote --acknowledge --remove-from-templates`
    Then the command succeeds
    When Claude runs `opencms.py template "Harbor Site" "Story kit"`
    Then the command's output contains:
      """
      { "version": 3, "layout": [{ "type": "heading" }, { "type": "repeat", "children": [{ "type": "text", "text": "{{b.text}}" }] }] }
      """
    And the command's output "layout.1.children" has 1 items
    When Claude runs `opencms.py update-global-field "Harbor Site" contact '{"schema": [{"uid": "name", "displayName": "Name", "type": "text"}]}'`
    Then the command fails with status 409 and code "breaking_changes"
    And the command's error contains:
      """
      { "details": { "templateFields": [{ "contentType": { "uid": "person" }, "path": "Person › Contact › Phone", "entriesWithValue": 1, "templates": [{ "name": "Card" }] }] } }
      """
    When Claude runs `opencms.py update-global-field "Harbor Site" contact '{"schema": [{"uid": "name", "displayName": "Name", "type": "text"}]}' --acknowledge --remove-from-templates`
    Then the command succeeds
    When Claude runs `opencms.py template "Harbor Site" "Card"`
    Then the command's output contains:
      """
      { "version": 3, "layout": [{ "type": "heading" }, { "type": "text", "text": "{{contact.name}}" }] }
      """
    And the command's output "layout" has 2 items

  Scenario: Saving a Word template's file, and replacing it
    Given a Word file "kit.docx" with the paragraphs:
      """
      {{title}}
      """
    And the project has the Word template "Kit" for "Press release" from "kit.docx"
    When Claude runs `opencms.py download-word-template "Harbor Site" Kit --out {folder}`
    Then the command succeeds
    And the command's output "path" is remembered as "saved template"
    When Claude runs `opencms.py replace-word-template "Harbor Site" Kit "{var:saved template}"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Kit", "kind": "docx", "version": 2 }
      """
    When Claude runs `opencms.py update-template "Harbor Site" Kit '{"name": "Press kit (Word)"}'`
    Then the command's output contains:
      """
      { "name": "Press kit (Word)", "kind": "docx" }
      """

  Scenario: Exporting an entry as Markdown: the .md file, or a zip when it shows pictures
    Given the job worker is running
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude runs `opencms.py export "Harbor Site" {entry:Harbor opens} --format md --out {folder}`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Harbor opens - Default.md" }
      """
    And Claude's folder has the file "Harbor opens - Default.md"
    Given the project has a content type "Gallery" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "photo", "displayName": "Photo", "type": "asset", "options": { "kind": "image" } }
      ]
      """
    And "Olive Owner" has uploaded the file "harbor.png"
    And "Olive Owner" has created a "Gallery" entry with:
      """
      { "title": "Harbor", "photo": "{var:harbor.png}" }
      """
    When Claude runs `opencms.py export "Harbor Site" {entry:Harbor} --format md --out {folder}`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Harbor - Default.zip" }
      """
    And Claude's folder has the file "Harbor - Default.zip"

  Scenario: Captioning images and diagrams, in their fields and in rich text
    Given the project has a content type "Gallery" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "photo", "displayName": "Photo", "type": "asset", "options": { "kind": "image" } },
        { "uid": "shots", "displayName": "Shots", "type": "asset", "multiple": true, "options": { "kind": "image" } },
        { "uid": "flow", "displayName": "Flow", "type": "diagram" },
        { "uid": "body", "displayName": "Body", "type": "rich_text" }
      ]
      """
    And "Olive Owner" has uploaded the file "harbor.png"
    And a draw.io diagram with a box "Start", remembered as "start"
    And "Olive Owner" has created a "Gallery" entry with:
      """
      { "title": "Harbor", "photo": "{var:harbor.png}", "shots": ["{var:harbor.png}", "{var:harbor.png}"],
        "body": { "type": "doc", "content": [
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "Pier" } },
          { "type": "diagram", "attrs": { "xml": "{var:start}" } }
        ] } }
      """
    And a file "boarding.drawio" on Claude's computer containing:
      """
      <mxfile><diagram id="d" name="Page-1"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>
      """
    When Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} photo "The new pier"`
    Then the command succeeds
    And the command's output contains:
      """
      { "field": "photo", "caption": "The new pier" }
      """
    When Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} shots "The ferry" --number 2`
    And Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} body "How boarding works" --number 2`
    And Claude runs `opencms.py import-diagram "Harbor Site" {entry:Harbor} flow {folder}/boarding.drawio --caption "Boarding"`
    Then every command succeeds
    And the entry "Harbor" holds:
      """
      {
        "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" },
        "shots": ["{var:harbor.png}", { "assetId": "{var:harbor.png}", "caption": "The ferry" }],
        "flow": { "caption": "Boarding" },
        "body": { "type": "doc", "content": [
          { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "Pier" } },
          { "type": "diagram", "attrs": { "xml": "{var:start}", "caption": "How boarding works" } }
        ] }
      }
      """
    When Claude runs `opencms.py import-diagram "Harbor Site" {entry:Harbor} body {folder}/boarding.drawio --replace 1`
    And Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} photo ""`
    Then every command succeeds
    And the entry "Harbor" holds:
      """
      { "photo": "{var:harbor.png}", "body": { "content": [{ "type": "image" }, { "type": "diagram", "attrs": { "caption": "How boarding works" } }] } }
      """
    When Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} shots "Nope" --number 3`
    Then the command fails with status 400
    And the command's error contains:
      """
      { "error": "The entry's \"shots\" has 2 pictures: there's no picture 3" }
      """
    When Claude runs `opencms.py set-caption "Harbor Site" {entry:Harbor} title "Nope"`
    Then the command fails with status 400

  Scenario: Making a Markdown template from the starter file, filling it in, and replacing it
    Given the job worker is running
    And "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "contacts": [{ "name": "Ann" }] }
      """
    When Claude runs `opencms.py starter-markdown-file "Harbor Site" press_release {folder}/notes.md`
    Then the command succeeds
    When Claude runs `opencms.py upload-markdown-template "Harbor Site" press_release "Press notes" {folder}/notes.md`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Press notes", "kind": "markdown", "file": { "filename": "notes.md" }, "warnings": [] }
      """
    When Claude runs `opencms.py export "Harbor Site" {entry:Harbor opens} --format md --template "Press notes" --out {folder}`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "Harbor opens - Press notes.md" }
      """
    Given a file "short.md" on Claude's computer containing:
      """
      # {{title}}
      """
    When Claude runs `opencms.py replace-markdown-template "Harbor Site" "Press notes" {folder}/short.md`
    Then the command succeeds
    And the command's output contains:
      """
      { "kind": "markdown", "version": 2, "file": { "filename": "short.md" }, "placeholders": 1 }
      """
    When Claude runs `opencms.py download-markdown-template "Harbor Site" "Press notes" --out {folder}/saved.md`
    Then the command succeeds
    And Claude's folder has the file "saved.md"

  Scenario: Numbering a template's headings
    Given the job worker is running
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude runs `opencms.py create-template "Harbor Site" press_release Numbered`
    Then the command succeeds
    When Claude runs `opencms.py update-template "Harbor Site" Numbered '{"layout": [{"type": "heading", "level": 1, "text": "Chapter 2", "numbered": true, "numbering": {"hidden": true, "start": "2"}}, {"type": "heading", "level": 2, "text": "{{title}}", "numbered": true, "numbering": {"style": "upper-alpha", "format": "Section #:"}}]}'`
    Then the command succeeds
    When Claude runs `opencms.py export "Harbor Site" {entry:Harbor opens} --format md --template Numbered --out {folder}`
    Then the command succeeds
    And the Markdown in "Harbor opens - Numbered.md" Claude saved shows:
      """
      # Chapter 2

      ## Section 2.A: Harbor opens
      """

  Scenario: Adding, renaming and deleting environments, the last only once confirmed
    When Claude runs `opencms.py add-environment "Harbor Site" preview Preview`
    Then the command succeeds
    When Claude runs `opencms.py rename-environment "Harbor Site" preview "Preview site"`
    Then the command's output contains:
      """
      { "uid": "preview", "name": "Preview site", "publishedCount": 0 }
      """
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the entry "Harbor opens" has been published to "preview"
    And a delivery token for the "preview" environment
    When Claude runs `opencms.py delete-environment "Harbor Site" preview`
    Then the command's output contains:
      """
      { "deleted": false, "publishedEntries": 1, "deliveryTokens": 1 }
      """
    And the entry "Harbor opens" is live in "preview"
    When Claude runs `opencms.py delete-environment "Harbor Site" preview --confirm preview`
    Then the command's output contains:
      """
      { "deleted": true }
      """
    And the entry "Harbor opens" isn't live anywhere

  Scenario: Making a Delivery API token for a website, and revoking it
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the entry "Harbor opens" has been published to "production"
    When Claude runs `opencms.py create-delivery-token "Harbor Site" "Harbor website" --env production`
    Then the command succeeds
    And the command's output "token" is remembered as "delivery token"
    When the website requests "/content-types/press_release/entries"
    Then the request succeeds
    When Claude runs `opencms.py delivery-tokens "Harbor Site"`
    Then the command's output contains:
      """
      [{ "name": "Harbor website", "environment": "production" }]
      """
    When Claude runs `opencms.py revoke-delivery-token "Harbor Site" "Harbor website"`
    Then the command succeeds
    When the website requests "/content-types/press_release/entries"
    Then the request is refused with status 401

  Scenario: Setting up a webhook, testing it, and seeing how it went
    Given a webhook receiver is listening
    When Claude runs `opencms.py create-webhook "Harbor Site" "Search index" {var:receiver url} --events entry.published,entry.unpublished`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Search index", "events": ["entry.published", "entry.unpublished"], "enabled": true }
      """
    When Claude runs `opencms.py test-webhook "Harbor Site" "Search index"`
    Then the command succeeds
    When the job worker runs
    Then the receiver has received 1 request
    When Claude runs `opencms.py webhook-deliveries "Harbor Site" "Search index"`
    Then the command's output contains:
      """
      [{ "event": "ping", "status": "succeeded", "responseStatus": 204 }]
      """
    And the command's output "0.id" is remembered as "delivery id"
    When Claude runs `opencms.py retry-webhook-delivery "Harbor Site" "Search index" {var:delivery id}`
    Then the command succeeds
    When the job worker runs
    Then the receiver has received 2 requests
    When Claude runs `opencms.py update-webhook "Harbor Site" "Search index" '{"enabled": false, "contentTypes": ["press_release"], "headers": {"X-Source": "cli"}}'`
    Then the command's output contains:
      """
      { "enabled": false, "contentTypes": ["press_release"], "headers": { "X-Source": "cli" } }
      """
    When Claude runs `opencms.py update-webhook "Harbor Site" "Search index" '{"enabled": false}'`
    Then the command's output contains:
      """
      { "enabled": false }
      """
    When Claude runs `opencms.py rotate-webhook-secret "Harbor Site" "Search index"`
    Then the command succeeds
    When Claude runs `opencms.py delete-webhook "Harbor Site" "Search index"`
    Then the command succeeds
    When Claude runs `opencms.py webhooks "Harbor Site"`
    Then the command's output contains:
      """
      []
      """

  Scenario: Saving the TypeScript types of the project's content
    When Claude runs `opencms.py types "Harbor Site" --out {folder}`
    Then the command succeeds
    And the command's output contains:
      """
      { "filename": "harbor-site-types.ts" }
      """
    And Claude's folder has the file "harbor-site-types.ts"

  Scenario: Renaming the project and the team, and reading the audit log
    When Claude runs `opencms.py update-project "Harbor Site" --name "Harbor Website" --description "The public site"`
    Then the command's output contains:
      """
      { "name": "Harbor Website", "slug": "harbor-site", "description": "The public site" }
      """
    When Claude runs `opencms.py update-team Harbor --description "Everything about the harbor"`
    Then the command's output contains:
      """
      { "name": "Harbor", "description": "Everything about the harbor" }
      """
    When Claude runs `opencms.py audit-log harbor-site --limit 1`
    Then the command's output contains:
      """
      [{ "action": "project.updated", "actor": { "name": "Olive Owner" } }]
      """

  Scenario: Saving a content type to the team library, and removing it
    When Claude runs `opencms.py save-to-library "Harbor Site" content_type press_release`
    Then the command succeeds
    When Claude runs `opencms.py library Harbor`
    Then the command's output contains:
      """
      [{ "kind": "content_type", "uid": "press_release", "version": 1 }]
      """
    When Claude runs `opencms.py remove-from-library Harbor press_release`
    Then the command succeeds
    When Claude runs `opencms.py library Harbor`
    Then the command's output contains:
      """
      []
      """

  Scenario: Org admins add people and teams; other people can't
    When Claude runs `opencms.py users`
    Then the command fails with status 403
    When Claude runs `opencms.py create-team Lighthouse`
    Then the command fails with status 403
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude runs `opencms.py create-user "Pat Person" pat.person@example.com N3w-Password!`
    Then the command succeeds
    When Claude runs `opencms.py create-team Lighthouse --owner pat.person@example.com`
    Then the command's output contains:
      """
      { "name": "Lighthouse", "slug": "lighthouse" }
      """
    When Claude runs `opencms.py update-user pat.person@example.com --org-role org_admin --deactivate`
    Then the command's output contains:
      """
      { "email": "pat.person@example.com", "orgRole": "org_admin", "isActive": false }
      """
    When Claude runs `opencms.py update-user "Ada Admin" --deactivate`
    Then the command fails with status 400

  Scenario: Letting someone sign in again after too many wrong passwords
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    And a user "Mo Member"
    And "Mo Member" has got the password wrong 5 times
    When Claude runs `opencms.py unlock-user mo.member@example.com`
    Then the command's output contains:
      """
      { "email": "mo.member@example.com", "signInLockedUntil": null }
      """
    And "Mo Member" can sign in again
    When Claude runs `opencms.py unlock-user nobody@example.com`
    Then the command fails with status 404

  Scenario: Seeing and changing how long records are kept (org admins)
    When Claude runs `opencms.py retention`
    Then the command fails with status 403
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude runs `opencms.py retention`
    Then the command's output contains:
      """
      { "settings": { "jobs": 7, "webhookDeliveries": 30, "exports": null }, "historyKeptVersions": 20, "lastRun": null }
      """
    When Claude runs `opencms.py set-retention --exports 30 --jobs 14 --audit-log forever`
    Then the command's output contains:
      """
      { "settings": { "jobs": 14, "exports": 30, "auditLog": null, "entryHistory": null } }
      """
    And the data retention settings are:
      | records                    | kept for |
      | Finished jobs              | 14 days  |
      | Webhook deliveries         | 30 days  |
      | Finished scheduled actions | 90 days  |
      | Exports                    | 30 days  |
      | Audit log                  | forever  |
      | Entry history              | forever  |
      | Notifications              | 90 days  |
    When Claude runs `opencms.py set-retention --jobs 0`
    Then the command fails with status 400
    When Claude runs `opencms.py set-retention`
    Then the command fails with status 400

  Scenario: Reading notifications and marking them as read
    Given "Ava Author" is an author of the project
    And "Ava Author" has created a "Press release" entry titled "Harbor opens"
    And "Ava Author" has moved the entry "Harbor opens" to "in review"
    When Claude runs `opencms.py notifications --unread`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "type": "review_requested", "text": "Ava Author submitted “Harbor opens” for review", "read": false, "entryId": "{entry:Harbor opens}" }]
      """
    When Claude runs `opencms.py read-notifications --all`
    Then the command's output contains:
      """
      { "marked": 1 }
      """
    And "Olive Owner" has 0 unread notifications
    When Claude runs `opencms.py read-notifications`
    Then the command fails with status 400

  Scenario: Discussing an entry in comments and mentioning someone
    Given "Eddie Editor" is an editor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude runs `opencms.py comment "Harbor Site" {entry:Harbor opens} "@Eddie Editor is the summary right?" --field summary`
    Then the command succeeds
    And the command's output contains:
      """
      { "field": "summary", "fieldName": "Summary", "resolved": false,
        "comments": [{ "body": "@Eddie Editor is the summary right?", "author": { "name": "Olive Owner" }, "mentions": [{ "name": "Eddie Editor" }] }] }
      """
    And the command's output "comments.0.id" is remembered as "question"
    And the first notification of "Eddie Editor" says "Olive Owner mentioned you in a comment on “Harbor opens”"
    When Claude runs `opencms.py comment "Harbor Site" {entry:Harbor opens} "Checked, it is." --reply-to {var:question}`
    Then the command's output contains:
      """
      { "comments": [{ "body": "@Eddie Editor is the summary right?" }, { "body": "Checked, it is." }] }
      """
    When Claude runs `opencms.py edit-comment "Harbor Site" {entry:Harbor opens} {var:question} "Is the summary right?"`
    Then the command's output contains:
      """
      { "comments": [{ "body": "Is the summary right?", "mentions": [] }, { "body": "Checked, it is." }] }
      """
    When Claude runs `opencms.py resolve-comment "Harbor Site" {entry:Harbor opens} {var:question}`
    Then the command's output contains:
      """
      { "resolved": true, "resolvedBy": { "name": "Olive Owner" } }
      """
    When Claude runs `opencms.py comments "Harbor Site" {entry:Harbor opens} --open`
    Then the command's output contains:
      """
      { "open": 0, "threads": [] }
      """
    When Claude runs `opencms.py resolve-comment "Harbor Site" {entry:Harbor opens} {var:question} --reopen`
    And Claude runs `opencms.py delete-comment "Harbor Site" {entry:Harbor opens} {var:question}`
    Then the command succeeds
    And the command's output contains:
      """
      { "deleted": true }
      """
    When Claude runs `opencms.py comments "Harbor Site" {entry:Harbor opens}`
    Then the command's output contains:
      """
      { "open": 1, "threads": [{ "comments": [{ "deleted": true }, { "body": "Checked, it is." }] }] }
      """
    When Claude runs `opencms.py mentionable "Harbor Site" {entry:Harbor opens}`
    Then the command's output contains:
      """
      [{ "name": "Eddie Editor", "email": "eddie.editor@example.com" }, { "name": "Olive Owner" }]
      """
    When Claude runs `opencms.py comment "Harbor Site" {entry:Harbor opens} "Hi" --field budget`
    Then the command fails with status 400 and code "unknown_field"

  Scenario: Seeing who else has an entry open before changing it
    Given "Eddie Editor" is an editor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Eddie Editor" is editing the entry "Harbor opens"
    When Claude runs `opencms.py presence "Harbor Site" {entry:Harbor opens}`
    Then the command succeeds
    And the command's output contains:
      """
      { "editing": 1, "people": [{ "name": "Eddie Editor", "state": "editing", "you": false }] }
      """
    When "Eddie Editor" closes the entry "Harbor opens"
    And Claude runs `opencms.py presence "Harbor Site" {entry:Harbor opens}`
    Then the command's output contains:
      """
      { "editing": 0, "people": [] }
      """

  Scenario: Adding review stages, moving entries through them and changing them
    Given "Eddie Editor" is an editor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    And the entry "Harbor opens" has reached the "in review" stage
    And the entry "Old news" has reached the "in review" stage
    When Claude runs `opencms.py add-stage "Harbor Site" "Legal review" --moved-in-by editor,owner --moved-out-by admin`
    Then the command succeeds
    And the command's output contains:
      """
      {
        "workflow": [{ "name": "Draft" }, { "name": "In review" }, { "name": "Legal review" }, { "name": "Approved" }],
        "stages": [{ "name": "Legal review", "enter": ["editor"], "leave": ["admin"], "entries": 0 }]
      }
      """
    When Claude runs `opencms.py add-stage "Harbor Site" "Brand review" --moved-in-by admin --moved-out-by publisher --before "Legal review"`
    Then the command succeeds
    And the command's output contains:
      """
      { "stages": [{ "name": "Brand review" }, { "name": "Legal review" }] }
      """
    When Claude runs `opencms.py workflow "Harbor Site" {entry:Harbor opens} "Brand review"`
    Then the command succeeds
    And the command's output contains:
      """
      { "stageName": "Brand review", "actions": { "transitions": [{ "label": "Send to Legal review" }, { "to": "draft", "label": "Return to draft" }] } }
      """
    When Claude runs `opencms.py bulk "Harbor Site" move --to "Brand review" --content-type press_release --stage "In review"`
    Then the command succeeds
    And the command's output contains:
      """
      { "summary": "1 moved to Brand review" }
      """
    When Claude runs `opencms.py change-stage "Harbor Site" "Brand review" --name "Brand sign-off" --moved-out-by publisher,admin`
    Then the command succeeds
    And the command's output contains:
      """
      { "stages": [{ "name": "Brand sign-off", "leave": ["publisher", "admin"], "entries": 2 }, { "name": "Legal review" }] }
      """
    And the entry "Old news" has the stage "Brand sign-off"
    When Claude runs `opencms.py remove-stage "Harbor Site" "Brand sign-off"`
    Then the command fails with status 409 and code "stage_in_use"
    When Claude runs `opencms.py remove-stage "Harbor Site" "Legal review"`
    Then the command succeeds
    When Claude runs `opencms.py stages "Harbor Site"`
    Then the command's output contains:
      """
      { "workflow": [{ "name": "Draft" }, { "name": "In review" }, { "name": "Brand sign-off" }, { "name": "Approved" }] }
      """

  Scenario: Seeing where you're signed in and signing out of other devices
    Given "Olive Owner" has signed in on the phone
    When Claude runs `opencms.py sessions`
    Then the command succeeds
    And the command's output contains:
      """
      [
        { "device": "Safari on iPhone", "current": false },
        { "device": "Firefox on Linux", "current": false }
      ]
      """
    When Claude runs `opencms.py end-session "Safari on iPhone"`
    Then the command succeeds
    And the command's output contains:
      """
      { "ended": 1, "device": "Safari on iPhone" }
      """
    And "Olive Owner" is signed out on the phone
    And "Olive Owner" is still signed in on the browser
    When Claude runs `opencms.py end-session "Safari on iPhone"`
    Then the command fails with status 404
    When Claude runs `opencms.py end-other-sessions`
    Then the command's output contains:
      """
      { "ended": 1 }
      """
    And "Olive Owner" is signed out on the browser
    When Claude runs `opencms.py whoami`
    Then the command succeeds

  Scenario: Signing someone out everywhere
    Given an org admin "Ada Admin"
    And a user "Mo Member"
    And "Mo Member" has signed in on the laptop
    And "Mo Member" has signed in on the phone
    When Claude runs `opencms.py sign-out-user mo.member@example.com`
    Then the command fails with status 403
    And "Mo Member" is still signed in on the phone
    Given "Ada Admin" has given Claude a personal access token
    When Claude runs `opencms.py sign-out-user mo.member@example.com`
    Then the command succeeds
    And the command's output contains:
      """
      { "email": "mo.member@example.com", "ended": 2 }
      """
    And "Mo Member" is signed out on the laptop
    And "Mo Member" is signed out on the phone
    And the audit log has "Ada Admin" signing "Mo Member" out everywhere

  Scenario: Giving someone a temporary password
    Given an org admin "Ada Admin"
    And a user "Mo Member"
    And "Mo Member" has signed in on the laptop
    When Claude runs `opencms.py reset-password mo.member@example.com Temp0rary-Pass!`
    Then the command fails with status 403
    And "Mo Member" is still signed in on the laptop
    Given "Ada Admin" has given Claude a personal access token
    When Claude runs `opencms.py reset-password mo.member@example.com Temp0rary-Pass!`
    Then the command succeeds
    And the command's output contains:
      """
      { "email": "mo.member@example.com", "mustChangePassword": true, "endedSessions": 1 }
      """
    And "Mo Member" is signed out on the laptop
    And "Mo Member" can sign in with "Temp0rary-Pass!"
    And the audit log has "Ada Admin" resetting the password of "Mo Member"
    When Claude runs `opencms.py reset-password "Mo Member" short`
    Then the command fails with status 400
    When Claude runs `opencms.py reset-password "Ada Admin" Temp0rary-Pass!`
    Then the command fails with status 400
    When Claude runs `opencms.py reset-password nobody@example.com Temp0rary-Pass!`
    Then the command fails with status 404

  Scenario: Claude waits until a temporary password has been changed
    Given "Olive Owner" has been given a temporary password
    When Claude runs `opencms.py whoami`
    Then the command's output contains:
      """
      { "email": "olive.owner@example.com", "mustChangePassword": true }
      """
    When Claude runs `opencms.py teams`
    Then the command fails with status 403 and code "password_change_required"

  Scenario: When OpenCMS asks Claude to slow down, the command waits and carries on
    Given the API allows 3 requests a minute
    And Claude has used up this minute's requests, which come back in 2 seconds
    When Claude runs `opencms.py whoami`
    Then the command succeeds
    And the command's output contains:
      """
      { "email": "olive.owner@example.com" }
      """
    And Claude waited about 2 seconds for OpenCMS

  Scenario: Deleting a project only once it's confirmed with its slug
    When Claude runs `opencms.py delete-project "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "deleted": false, "project": { "slug": "harbor-site" } }
      """
    When Claude runs `opencms.py delete-project "Harbor Site" --confirm harbor`
    Then the command fails with status 400 and code "confirmation_required"
    When Claude runs `opencms.py delete-project "Harbor Site" --confirm harbor-site`
    Then the command succeeds
    When "Olive Owner" sends GET "/api/projects/{project}"
    Then the request is refused with status 404

  Scenario: Configuring an environment Site URL and minting a preview token
    When Claude runs `opencms.py set-environment-url "Harbor Site" staging https://staging.example.com/`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "staging", "baseUrl": "https://staging.example.com" }
      """
    When Claude runs `opencms.py create-delivery-token "Harbor Site" "Staging Preview" --env staging --preview`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Staging Preview", "environment": "staging", "preview": true }
      """

  Scenario: Duplicating an entry, checking where it is used, and publishing with references
    Given the project has a content type "Author" with fields:
      | uid   | name | type | required |
      | title | Name | text | yes      |
    And the project has a content type "Story" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "slug", "displayName": "Slug", "type": "text", "unique": true },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["author"] }
      ]
      """
    When "Olive Owner" starts an "Author" entry with:
      """
      { "title": "Ada" }
      """
    And "Olive Owner" starts a "Story" entry with:
      """
      { "title": "Engines", "slug": "engines", "author": "{entry:Ada}" }
      """
    And Claude runs `opencms.py duplicate-entry "Harbor Site" {entry:Engines}`
    Then the command succeeds
    And the command's output contains:
      """
      { "title": "Engines (copy)", "clearedUniqueFields": ["slug"] }
      """
    When Claude runs `opencms.py where-used "Harbor Site" {entry:Ada}`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 2 }
      """
    When Claude runs `opencms.py publish-check "Harbor Site" {entry:Engines} --env production`
    Then the command succeeds
    And the command's output contains:
      """
      { "environment": "production", "summary": { "unpublished": 1, "publishable": 1 } }
      """
    When Claude runs `opencms.py publish "Harbor Site" {entry:Engines} --env production --with-references`
    Then the command succeeds
    And the command's output contains:
      """
      { "publishedReferences": [{ "title": "Ada" }] }
      """

  Scenario: Managing project taxonomies and filtering entries by term
    When Claude runs `opencms.py create-taxonomy "Harbor Site" '{"name": "Topics", "terms": [{"uid": "harbor", "name": "Harbor"}, {"uid": "ferries", "name": "Ferries", "parentUid": "harbor"}]}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "topics", "name": "Topics", "version": 1, "termCount": 2 }
      """
    When Claude runs `opencms.py taxonomies "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "uid": "topics", "name": "Topics", "termCount": 2 }]
      """
    When Claude runs `opencms.py update-taxonomy "Harbor Site" topics '{"name": "Harbor Topics", "terms": [{"uid": "harbor", "name": "Harbor"}, {"uid": "ferries", "name": "Ferries", "parentUid": "harbor"}, {"uid": "events", "name": "Events"}]}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "topics", "name": "Harbor Topics", "version": 2, "termCount": 3 }
      """
    When Claude runs `opencms.py taxonomy "Harbor Site" topics`
    Then the command succeeds
    And the command's output contains:
      """
      { "uid": "topics", "name": "Harbor Topics", "version": 2 }
      """
    When Claude runs `opencms.py delete-taxonomy "Harbor Site" topics`
    Then the command succeeds

  Scenario: Managing SSO providers and checking/resetting MFA via CLI
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude runs `opencms.py mfa-status`
    Then the command succeeds
    And the command's output contains:
      """
      { "enabled": false }
      """
    When Claude runs `opencms.py create-sso-provider '{"name": "Okta Corp", "slug": "okta-corp", "preset": "okta", "issuer": "https://corp.okta.com/oauth2/default", "clientId": "okta-1", "clientSecret": "sec-1"}'`
    Then the command succeeds
    And the command's output "id" is remembered as "sso_provider"
    And the command's output contains:
      """
      { "slug": "okta-corp", "hasClientSecret": true, "enabled": true }
      """
    When Claude runs `opencms.py sso-providers`
    Then the command succeeds
    And the command's output contains:
      """
      [{ "slug": "okta-corp" }]
      """
    When Claude runs `opencms.py update-sso-provider {var:sso_provider} '{"enabled": false}'`
    Then the command succeeds
    And the command's output contains:
      """
      { "enabled": false }
      """
    When Claude runs `opencms.py delete-sso-provider {var:sso_provider}`
    Then the command succeeds

  Scenario: Publishing and unpublishing specific languages from the command line
    Given the project delivers content in the locales:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And the project has a content type "Poster" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Lighthouse" }
      """
    And "Olive Owner" has translated the entry "Lighthouse" into "fr-fr" with:
      """
      { "title": "Phare" }
      """
    When Claude runs `opencms.py publish "Harbor Site" {entry:Lighthouse} --env production --locales fr-fr`
    Then the command succeeds
    And the command's output contains:
      """
      { "publishedLocales": { "production": ["fr-fr"] } }
      """
    When Claude runs `opencms.py unpublish "Harbor Site" {entry:Lighthouse} --env production --locales fr-fr`
    Then the command succeeds
    And the command's output contains:
      """
      { "published": [] }
      """

  Scenario: DAM upgrades via CLI: nested folders, asset metadata, and Asset Trash
    Given "Olive Owner" has uploaded the file "banner.png", 400 by 200 pixels
    When Claude runs `opencms.py create-folder "Harbor Site" "Brand"`
    Then the command succeeds
    When Claude runs `opencms.py create-folder "Harbor Site" "Logos" --parent "Brand"`
    Then the command succeeds
    And the command's output contains:
      """
      { "name": "Logos" }
      """
    When Claude runs `opencms.py update-asset "Harbor Site" "banner.png" --tags "hero,homepage" --copyright "© 2026 Harbor" --credit "Ada" --focal-point 0.25,0.5`
    Then the command succeeds
    And the command's output contains:
      """
      { "tags": ["hero", "homepage"], "copyright": "© 2026 Harbor", "credit": "Ada", "focalPoint": { "x": 0.25, "y": 0.5 } }
      """
    When Claude runs `opencms.py assets "Harbor Site" --tag hero`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1 }
      """
    When Claude runs `opencms.py delete-asset "Harbor Site" "banner.png"`
    Then the command succeeds
    When Claude runs `opencms.py asset-trash "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "total": 1 }
      """
    When Claude runs `opencms.py empty-asset-trash "Harbor Site"`
    Then the command succeeds
    And the command's output contains:
      """
      { "deleted": 1 }
      """

  Scenario: A revoked token stops working at once
    Given "Olive Owner" has revoked Claude's token
    When Claude runs `opencms.py whoami`
    Then the command fails with status 401
