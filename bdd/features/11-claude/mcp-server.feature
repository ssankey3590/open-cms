Feature: Claude Desktop's connector
  Claude Desktop can't reach an app running on your computer from its cloud sandbox, so it
  starts a small local connector (an MCP server, skills/mcp/opencms_mcp.py) that gives it the
  same abilities as the skills, as tools. The connector uses the token saved by
  `opencms.py configure` and acts as its owner. A tool that fails reports the problem to
  Claude as its result, so Claude can read it and try again.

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
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text", "required": true },
          { "uid": "email", "displayName": "Email", "type": "text", "options": { "format": "email" } }
        ] }
      ]
      """
    And "Olive Owner" has given Claude a personal access token

  Scenario Outline: Claude Desktop starts the connector
    When Claude Desktop starts the OpenCMS connector asking for protocol "<asked>"
    Then the connector introduces itself as "opencms" speaking protocol "<spoken>"
    And the connector answers only the request, not the notification

    Examples:
      | asked      | spoken     |
      | 2025-06-18 | 2025-06-18 |
      | 2024-11-05 | 2024-11-05 |
      | 1999-01-01 | 2025-06-18 |

  Scenario: The connector offers Claude the skills' abilities as tools
    When Claude Desktop asks the OpenCMS connector for its tools
    Then the connector offers the tools:
      | opencms_whoami          |
      | opencms_list_projects   |
      | opencms_reference       |
      | opencms_content_types   |
      | opencms_create_entry    |
      | opencms_update_entry    |
      | opencms_list_entries    |
      | opencms_copy_field      |
      | opencms_markdown_field  |
      | opencms_unique_field    |
      | opencms_auto_id_field   |
      | opencms_recount_ids     |
      | opencms_set_caption     |
      | opencms_import_table    |
      | opencms_export_table    |
      | opencms_export_entries  |
      | opencms_import_entries  |
      | opencms_team_members    |
      | opencms_project_members |
      | opencms_roles           |
      | opencms_languages       |
      | opencms_create_project  |
      | opencms_global_fields   |
      | opencms_translate_entry |
      | opencms_move_entry      |
      | opencms_bulk            |
      | opencms_publish_entry   |
      | opencms_scheduled       |
      | opencms_releases        |
      | opencms_templates       |
      | opencms_upload_markdown_template |
      | opencms_blueprints      |
      | opencms_entry_history   |
      | opencms_entry_exports   |
      | opencms_delete          |
      | opencms_trash           |
      | opencms_assets          |
      | opencms_asset_folders   |
      | opencms_template        |
      | opencms_environments    |
      | opencms_delivery_tokens |
      | opencms_webhooks        |
      | opencms_types           |
      | opencms_settings        |
      | opencms_library         |
      | opencms_users           |
      | opencms_sessions        |
      | opencms_retention       |
      | opencms_notifications   |
      | opencms_comments        |
      | opencms_presence        |
      | opencms_workflow_stages |
      | opencms_reusable_blocks |
      | opencms_delete_project  |
      | opencms_api             |
    And every tool says what it does and which arguments it needs

  Scenario: The connector acts as the token's owner
    When Claude Desktop calls the tool "opencms_whoami"
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Olive Owner", "email": "olive.owner@example.com" }
      """

  Scenario: Creating an entry with a tool, which then shows in the app
    When Claude Desktop calls the tool "opencms_create_entry" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "fields": { "title": "Harbor opens", "contacts": [{ "name": "Ada Lovelace" }] } }
      """
    Then the tool call succeeds
    And the tool's result "id" is remembered as "entry"
    When "Olive Owner" sends GET "/api/projects/{project}/entries/{var:entry}"
    Then the response contains:
      """
      { "title": "Harbor opens", "workflowStage": "draft", "fields": { "contacts": [{ "name": "Ada Lovelace" }] } }
      """

  Scenario: Listing entries with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    When Claude Desktop calls the tool "opencms_list_entries" with:
      """
      { "project": "harbor-site", "content_type": "press_release", "query": "ferry" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 1, "items": [{ "title": "Ferry timetable" }] }
      """

  Scenario: Searching entries by the text in their fields with a tool
    Given "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "contacts": [{ "name": "Ada Lovelace" }] }
      """
    When Claude Desktop calls the tool "opencms_list_entries" with:
      """
      { "project": "harbor-site", "query": "lovelace" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 1, "items": [{ "title": "Harbor opens", "match": { "field": "Contacts › Name", "text": "Ada Lovelace" } }] }
      """

  Scenario: Exporting entries to a spreadsheet on this computer
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_export_entries" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "columns": ["title"], "format": "csv", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "filename": "Press release.csv", "entries": 1, "columns": ["Headline"] }
      """
    And the spreadsheet "Press release.csv" the tool saved has the rows:
      | Headline     |
      | Harbor opens |

  Scenario: Importing entries from a spreadsheet on this computer
    Given a file "releases.csv" on Claude's computer containing:
      """
      Headline,Contacts › Name
      Ferry timetable,Ada
      Night market,Cy
      """
    When Claude Desktop calls the tool "opencms_import_entries" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "path": "{folder}/releases.csv", "preview": true }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "counts": { "rows": 2, "create": 2, "update": 0, "problems": 0 } }
      """
    When Claude Desktop calls the tool "opencms_import_entries" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "path": "{folder}/releases.csv" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "created": 2, "updated": 0, "skipped": 0 }
      """
    When Claude Desktop calls the tool "opencms_list_entries" with:
      """
      { "project": "harbor-site", "content_type": "press_release" }
      """
    Then the tool's result contains:
      """
      { "total": 2 }
      """

  Scenario: Changing a team's members with a tool
    Given a user "Pat Person"
    When Claude Desktop calls the tool "opencms_team_members" with:
      """
      { "team": "Harbor", "action": "add", "person": "pat.person@example.com", "role": "team_admin" }
      """
    Then the tool call succeeds
    And in the app, "Pat Person" is a team admin of "Harbor"

  Scenario: Making a custom role and giving it to a project member with tools
    Given "Pat Person" is a team member of "Harbor"
    When Claude Desktop calls the tool "opencms_roles" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Fact checker", "from": "author" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_roles" with:
      """
      { "project": "Harbor Site", "action": "limit", "role": "Fact checker", "content_types": ["press_release"] }
      """
    Then the tool call succeeds
    And in the app, the "Fact checker" role's entries are limited to "press_release"
    When Claude Desktop calls the tool "opencms_project_members" with:
      """
      { "project": "Harbor Site", "action": "add", "person": "pat.person@example.com", "role": "Fact checker" }
      """
    Then the tool call succeeds
    And in the app, "Pat Person" holds the project role "Fact checker"

  Scenario: Adding a language with a tool, and removing it in two steps
    When Claude Desktop calls the tool "opencms_languages" with:
      """
      { "project": "Harbor Site", "action": "add", "code": "de-de", "name": "German" }
      """
    Then the tool call succeeds
    And the project's languages are:
      | code  | name    | fallback |
      | en-us | English |          |
      | de-de | German  |          |
    When Claude Desktop calls the tool "opencms_languages" with:
      """
      { "project": "Harbor Site", "action": "remove", "code": "de-de" }
      """
    Then the tool's result contains:
      """
      { "removed": false }
      """
    When Claude Desktop calls the tool "opencms_languages" with:
      """
      { "project": "Harbor Site", "action": "remove", "code": "de-de", "confirm": "de-de" }
      """
    Then the tool call succeeds
    And the project's languages are:
      | code  | name    | fallback |
      | en-us | English |          |

  Scenario: Creating a project with a tool
    When Claude Desktop calls the tool "opencms_create_project" with:
      """
      { "team": "Harbor", "name": "Harbor Intranet", "description": "For staff" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Harbor Intranet", "slug": "harbor-intranet", "description": "For staff" }
      """

  Scenario: Letting a text field hold Markdown with a tool
    When Claude Desktop calls the tool "opencms_markdown_field" with:
      """
      { "project": "Harbor Site", "schema": "press_release", "field": "contacts.name" }
      """
    Then the tool call succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "contacts", "fields": [{ "uid": "name", "options": { "markdown": true } }, { "uid": "email" }] }] }
      """
    When Claude Desktop calls the tool "opencms_markdown_field" with:
      """
      { "project": "Harbor Site", "schema": "press_release", "field": "title" }
      """
    Then the tool call fails saying "The title field can’t be Markdown"

  Scenario: Making a field unique with a tool
    When Claude Desktop calls the tool "opencms_unique_field" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "field": "title" }
      """
    Then the tool call succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title", "unique": true }, { "uid": "contacts" }] }
      """
    When Claude Desktop calls the tool "opencms_unique_field" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "field": "contacts" }
      """
    Then the tool call fails with:
      """
      { "error": "\"contacts\" isn't a top-level single-line text or number field of content type \"press_release\"", "status": 400 }
      """

  Scenario: Numbering a list's items with Auto IDs with a tool
    Given "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Launch", "contacts": [{ "name": "Ada" }, { "name": "Grace" }] }
      """
    When Claude Desktop calls the tool "opencms_auto_id_field" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "field": "contacts", "prefix": "PR-", "digits": 3, "parent": true }
      """
    Then the tool call succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "contacts", "fields": [
        { "uid": "id", "type": "auto_id", "options": { "prefix": "PR-", "digits": 3, "start": 1, "recount": "manual" } },
        { "uid": "parent", "type": "parent_id" },
        { "uid": "name" },
        { "uid": "email" }
      ] }] }
      """
    And the list "contacts" of the entry "Launch" holds:
      | id     | parent | name  |
      | PR-001 |        | Ada   |
      | PR-002 |        | Grace |
    When Claude Desktop calls the tool "opencms_auto_id_field" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "field": "contacts", "prefix": "PR-", "digits": 3, "children": true }
      """
    Then the tool call succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the response contains:
      """
      { "schema": [{ "uid": "title" }, { "uid": "contacts", "fields": [
        { "uid": "id", "type": "auto_id" },
        { "uid": "parent", "type": "parent_id" },
        { "uid": "children", "type": "child_ids" },
        { "uid": "name" },
        { "uid": "email" }
      ] }] }
      """
    When Claude Desktop calls the tool "opencms_auto_id_field" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "field": "title", "prefix": "PR-" }
      """
    Then the tool call fails with:
      """
      { "error": "\"title\" isn't a list of groups of content type \"press_release\"", "status": 400 }
      """

  Scenario: Recounting a list's IDs with a tool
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
    When Claude Desktop calls the tool "opencms_recount_ids" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "tasks", "mode": "order" }
      """
    Then the tool call succeeds
    And the list "tasks" of the entry "Harbor" holds:
      | id    | name |
      | CAD-1 | a    |
      | CAD-2 | b    |
    When Claude Desktop calls the tool "opencms_recount_ids" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "tasks", "mode": "sideways" }
      """
    Then the tool call fails saying "mode must be gaps or order"

  Scenario: Making a global field and changing it with tools
    When Claude Desktop calls the tool "opencms_global_fields" with:
      """
      { "project": "Harbor Site", "action": "create", "definition": { "title": "Address", "schema": [
        { "uid": "street", "displayName": "Street", "type": "text" }
      ] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_global_fields" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "address", "changes": { "schema": [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" }
      ] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_global_fields" with:
      """
      { "project": "Harbor Site", "uid": "address" }
      """
    Then the tool's result contains:
      """
      { "uid": "address", "version": 2, "schema": [{ "uid": "street" }, { "uid": "city" }] }
      """

  Scenario: Making a reusable block and updating a content type to its new version with a tool
    Given the project has a content type "Story" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
        ] }
      ]
      """
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "create", "definition": { "title": "Media panel", "fields": [{ "uid": "caption", "displayName": "Caption", "type": "text" }] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "add_to_content_type", "uid": "media_panel", "content_type": "story", "blocks_field": "body" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "media_panel", "changes": { "fields": [{ "uid": "credit", "displayName": "Credit", "type": "text" }] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "apply", "uid": "media_panel", "content_types": ["story"] }
      """
    Then the tool call fails with:
      """
      { "status": 409, "details": { "code": "breaking_changes" } }
      """
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "apply", "uid": "media_panel", "content_types": ["story"], "acknowledge": true }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "updated": [{ "uid": "story", "version": 3 }] }
      """

  Scenario: Taking an entry through review and publishing it with tools
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And a delivery token for the "production" environment
    When Claude Desktop calls the tool "opencms_move_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "to": "in_review", "comment": "Ready" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_move_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "to": "approved" }
      """
    Then the entry "Harbor opens" has the stage "approved"
    When Claude Desktop calls the tool "opencms_publish_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool call succeeds
    And the entry "Harbor opens" is live in "production"
    When Claude Desktop calls the tool "opencms_publish_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "unpublish": true }
      """
    Then the entry "Harbor opens" isn't live anywhere

  Scenario: Scheduling publishing with a tool, and cancelling it
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the time 3 hours from now is remembered as "launch"
    When Claude Desktop calls the tool "opencms_scheduled" with:
      """
      { "project": "Harbor Site", "action": "publish", "entry_id": "{entry:Harbor opens}", "at": "{var:launch}", "environments": ["production", "staging"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      [{ "action": "publish", "environment": "production", "status": "scheduled" }, { "action": "publish", "environment": "staging", "status": "scheduled" }]
      """
    And the tool's result "1.id" is remembered as "staging launch"
    When Claude Desktop calls the tool "opencms_scheduled" with:
      """
      { "project": "Harbor Site", "action": "cancel", "scheduled_id": "{var:staging launch}" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_scheduled" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool's result contains:
      """
      { "upcoming": [{ "environment": "production", "entry": { "title": "Harbor opens" } }], "recent": [{ "environment": "staging", "status": "cancelled" }] }
      """
    When 3 hours go by
    And the job worker runs
    Then the entry "Harbor opens" is live in "production"

  Scenario: Putting a release together and sending it out with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Ferry timetable"
    And the entry "Ferry timetable" has been published to "production"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    And the time 2 hours from now is remembered as "night"
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Spring launch", "environment": "production", "description": "Everything about the opening" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Spring launch", "description": "Everything about the opening", "environment": "production", "status": "open", "summary": "No entries yet" }
      """
    And the tool's result "id" is remembered as "release"
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "update", "release_id": "{var:release}", "description": "The harbor's opening day" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Spring launch", "description": "The harbor's opening day" }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "add", "release_id": "{var:release}", "entry_ids": ["{entry:Harbor opens}"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "summary": "1 to publish", "items": [{ "entry": { "title": "Harbor opens" }, "action": "publish", "state": "ok" }] }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "add", "release_id": "{var:release}", "entry_ids": ["{entry:Ferry timetable}"], "release_action": "unpublish" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "summary": "1 to publish, 1 to unpublish" }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Ferry timetable}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "releases": [{ "name": "Spring launch", "status": "open", "summary": "1 to publish, 1 to unpublish" }] }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "add", "release_id": "{var:release}", "entry_ids": ["{entry:Old news}"] }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_trash" with:
      """
      { "project": "Harbor Site", "action": "delete_forever", "entry_id": "{entry:Old news}" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "run", "release_id": "{var:release}" }
      """
    Then the tool call fails with:
      """
      { "status": 409, "details": { "code": "release_problems", "problems": [{ "title": "Old news" }] } }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "get", "release_id": "{var:release}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "items": [{ "entry": { "title": "Harbor opens" }, "action": "publish" }, { "entry": { "title": "Ferry timetable" }, "action": "unpublish" },
                  { "entry": { "title": "Old news" }, "action": "publish", "state": "missing" }] }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "remove", "release_id": "{var:release}", "entry_id": "{entry:Old news}" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "run", "release_id": "{var:release}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "status": "released", "releasedBy": { "name": "Olive Owner" } }
      """
    And the entry "Harbor opens" is live in "production"
    And the entry "Ferry timetable" isn't live anywhere
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Night landing", "environment": "production" }
      """
    Then the tool call succeeds
    And the tool's result "id" is remembered as "night release"
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "add", "release_id": "{var:night release}", "entry_ids": ["{entry:Ferry timetable}"] }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "schedule", "release_id": "{var:night release}", "at": "{var:night}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "status": "scheduled", "scheduledBy": { "name": "Olive Owner" } }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "unschedule", "release_id": "{var:night release}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "status": "open" }
      """
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "schedule", "release_id": "{var:night release}", "at": "{var:night}" }
      """
    Then the tool call succeeds
    When 2 hours go by
    And the job worker runs
    Then the entry "Ferry timetable" is live in "production"
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site", "action": "delete", "release_id": "{var:release}" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_releases" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "releases": [{ "name": "Night landing", "status": "released" }] }
      """

  Scenario: Translating an entry with a tool
    Given the project has a content type "Notice" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And the project's languages are set to:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And "Olive Owner" has created a "Notice" entry titled "Closed today"
    When Claude Desktop calls the tool "opencms_translate_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Closed today}", "locale": "fr-fr", "fields": { "title": "Fermé aujourd'hui" } }
      """
    Then the tool call succeeds
    And the entry "Closed today" has the "fr-fr" translation:
      """
      { "title": "Fermé aujourd'hui" }
      """

  Scenario: Listing templates and saving a starter Word file with a tool
    When Claude Desktop calls the tool "opencms_create_template" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "name": "Press kit" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_templates" with:
      """
      { "project": "Harbor Site", "content_type": "press_release" }
      """
    Then the tool's result contains:
      """
      [{ "name": "Press kit" }]
      """
    When Claude Desktop calls the tool "opencms_templates" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "starter_path": "{folder}/press-release.docx" }
      """
    Then the tool call succeeds
    And the Word file "press-release.docx" the tool saved mentions "{{title}}"

  Scenario: Captioning an image and a diagram with tools
    Given the project has a content type "Gallery" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "photo", "displayName": "Photo", "type": "asset", "options": { "kind": "image" } },
        { "uid": "flow", "displayName": "Flow", "type": "diagram" },
        { "uid": "body", "displayName": "Body", "type": "rich_text" }
      ]
      """
    And "Olive Owner" has uploaded the file "harbor.png"
    And "Olive Owner" has created a "Gallery" entry with:
      """
      { "title": "Harbor", "photo": "{var:harbor.png}",
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "Pier" } }] } }
      """
    When Claude Desktop calls the tool "opencms_set_caption" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "photo", "caption": "The new pier" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "field": "photo", "caption": "The new pier" }
      """
    When Claude Desktop calls the tool "opencms_set_caption" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "body", "number": 1, "caption": "At dawn" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_import_diagram" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "flow", "caption": "Boarding",
        "xml": "<mxfile><diagram id=\"d\" name=\"Page-1\"><mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel></diagram></mxfile>" }
      """
    Then the tool call succeeds
    And the entry "Harbor" holds:
      """
      {
        "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" },
        "flow": { "caption": "Boarding" },
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "Pier", "caption": "At dawn" } }] }
      }
      """
    When Claude Desktop calls the tool "opencms_set_caption" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "field": "title", "caption": "Nope" }
      """
    Then the tool call fails saying "isn't an image, diagram or rich text field"

  Scenario: Making a Markdown template and exporting an entry with it, with tools
    Given the job worker is running
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_templates" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "starter_path": "{folder}/press-release.md" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_upload_markdown_template" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "name": "Press notes", "path": "{folder}/press-release.md" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Press notes", "kind": "markdown", "warnings": [] }
      """
    When Claude Desktop calls the tool "opencms_export_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "format": "md", "template": "Press notes", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "filename": "Harbor opens - Press notes.md" }
      """
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Press notes", "action": "download_file", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "filename": "press-release.md" }
      """

  Scenario: A Markdown export with pictures is saved as a zip
    Given the job worker is running
    And the project has a content type "Gallery" with schema:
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
    When Claude Desktop calls the tool "opencms_export_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor}", "format": "md", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "filename": "Harbor - Default.zip" }
      """
    And Claude's folder has the file "Harbor - Default.zip"

  Scenario: Numbering a template's headings with tools
    Given the job worker is running
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_create_template" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "name": "Numbered" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Numbered", "action": "update", "changes": { "layout": [
        { "type": "heading", "level": 2, "text": "{{title}}", "numbered": true, "numbering": { "start": "4.1", "style": "lower-roman", "format": "Part #" } }
      ] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_export_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "format": "md", "template": "Numbered", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the Markdown in "Harbor opens - Numbered.md" Claude saved shows:
      """
      ## Part 4.i Harbor opens
      """

  Scenario: Adding a blueprint to the project with a tool
    When Claude Desktop calls the tool "opencms_blueprints" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool call succeeds
    And the tool's result "0.title" is remembered as "first blueprint"
    When Claude Desktop calls the tool "opencms_blueprints" with:
      """
      { "project": "Harbor Site", "install": "{var:first blueprint}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "kind": "content_type" }
      """

  Scenario: Restoring an earlier version of an entry with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And 11 minutes go by before the next save
    And "Olive Owner" saves the entry "Harbor opens" with:
      """
      { "title": "Harbor opens today" }
      """
    When Claude Desktop calls the tool "opencms_entry_history" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens today}" }
      """
    Then the tool's result contains:
      """
      [{ "version": 2 }, { "version": 1 }]
      """
    When Claude Desktop calls the tool "opencms_entry_history" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens today}", "compare": 1 }
      """
    Then the tool's result contains:
      """
      {
        "from": { "version": 1 }, "to": { "version": 2, "current": true },
        "changes": [{ "label": "Headline", "kind": "changed", "before": "Harbor opens", "after": "Harbor opens today" }]
      }
      """
    When Claude Desktop calls the tool "opencms_entry_history" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens today}", "compare": 2, "with": 1 }
      """
    Then the tool's result contains:
      """
      { "from": { "version": 2 }, "to": { "version": 1 }, "changes": [{ "before": "Harbor opens today", "after": "Harbor opens" }] }
      """
    When Claude Desktop calls the tool "opencms_entry_history" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens today}", "restore": 1 }
      """
    Then the tool's result contains:
      """
      { "title": "Harbor opens", "version": 3 }
      """

  Scenario: Saving an entry's export again with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" exports the entry "Harbor opens" as Word
    And the job worker runs
    When Claude Desktop calls the tool "opencms_entry_exports" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool's result "0.id" is remembered as "export"
    When Claude Desktop calls the tool "opencms_entry_exports" with:
      """
      { "project": "Harbor Site", "export_id": "{var:export}", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "filename": "Harbor opens - Default.docx" }
      """

  Scenario: Deleting an entry and an unused content type with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_delete" with:
      """
      { "project": "Harbor Site", "what": "content_type", "id": "press_release" }
      """
    Then the tool call fails saying "entries"
    When Claude Desktop calls the tool "opencms_delete" with:
      """
      { "project": "Harbor Site", "what": "entry", "id": "{entry:Harbor opens}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "trashed": "{entry:Harbor opens}", "title": "Harbor opens" }
      """
    When Claude Desktop calls the tool "opencms_delete" with:
      """
      { "project": "Harbor Site", "what": "content_type", "id": "press_release" }
      """
    Then the tool call fails saying "in the Trash"
    When Claude Desktop calls the tool "opencms_delete" with:
      """
      { "project": "Harbor Site", "what": "entry", "id": "{entry:Harbor opens}", "forever": true }
      """
    Then the tool call succeeds
    And the entry "Harbor opens" is gone for good
    When Claude Desktop calls the tool "opencms_delete" with:
      """
      { "project": "Harbor Site", "what": "content_type", "id": "press_release" }
      """
    Then the tool call succeeds
    When "Olive Owner" sends GET "/api/projects/{project}/content-types/press_release"
    Then the request is refused with status 404

  Scenario: Describing and downloading a file with a tool
    Given "Olive Owner" has uploaded the file "harbor.png", 400 by 300 pixels
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "update", "asset": "harbor.png", "title": "Harbor", "alt": "Boats at the quay" }
      """
    Then the tool's result contains:
      """
      { "title": "Harbor", "alt": "Boats at the quay" }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "download", "asset": "Harbor", "out_dir": "{folder}", "width": 40, "format": "webp" }
      """
    Then the tool call succeeds
    And the image "harbor.webp" Claude saved is 40 by 30 pixels
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "asset": "Harbor" }
      """
    Then the tool's result contains:
      """
      { "filename": "harbor.png", "usedBy": [] }
      """

  Scenario: Sorting files into folders with a tool
    Given "Olive Owner" has uploaded the file "harbor.png"
    When Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Photos" }
      """
    Then the tool's result contains:
      """
      { "name": "Photos", "assets": 0 }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "move", "assets": ["harbor.png"], "folder": "Photos" }
      """
    Then the tool's result contains:
      """
      { "moved": 1 }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "folder": "Photos" }
      """
    Then the tool's result contains:
      """
      { "total": 1, "items": [{ "filename": "harbor.png" }] }
      """
    When Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site", "action": "delete", "folder": "Photos" }
      """
    Then the tool call fails saying "Move or delete its 1 file first"
    When Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site", "action": "rename", "folder": "Photos", "name": "Harbor" }
      """
    And Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool's result contains:
      """
      { "unfiled": 0, "items": [{ "name": "Harbor", "assets": 1 }] }
      """

  Scenario: Discussing an entry in comments with a tool
    Given "Eddie Editor" is an editor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "add", "text": "@Eddie Editor please check the contacts", "field": "contacts" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "field": "contacts", "fieldName": "Contacts", "comments": [{ "mentions": [{ "name": "Eddie Editor" }] }] }
      """
    And the tool's result "comments.0.id" is remembered as "question"
    And the first notification of "Eddie Editor" says "Olive Owner mentioned you in a comment on “Harbor opens”"
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "reply", "comment": "{var:question}", "text": "Done." }
      """
    And Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "resolve", "comment": "{var:question}" }
      """
    Then the tool's result contains:
      """
      { "resolved": true, "comments": [{ "body": "@Eddie Editor please check the contacts" }, { "body": "Done." }] }
      """
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool's result contains:
      """
      { "open": 0, "threads": [{ "resolved": true }] }
      """
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "edit", "comment": "{var:question}", "text": "Please check the contacts" }
      """
    Then the tool's result contains:
      """
      { "comments": [{ "body": "Please check the contacts" }, { "body": "Done." }] }
      """
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "delete", "comment": "{var:question}" }
      """
    Then the tool's result contains:
      """
      { "deleted": true }
      """
    When Claude Desktop calls the tool "opencms_comments" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "action": "people" }
      """
    Then the tool's result contains:
      """
      [{ "name": "Eddie Editor" }, { "name": "Olive Owner" }]
      """

  Scenario: Seeing who has an entry open with a tool
    Given "Eddie Editor" is an editor of the project
    And "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Eddie Editor" is editing the entry "Harbor opens"
    When Claude Desktop calls the tool "opencms_presence" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "editing": 1, "people": [{ "name": "Eddie Editor", "state": "editing" }] }
      """

  Scenario: Adding a review stage and moving an entry into it with tools
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And the entry "Harbor opens" has reached the "in review" stage
    When Claude Desktop calls the tool "opencms_workflow_stages" with:
      """
      { "project": "Harbor Site", "action": "add", "name": "Legal review", "moved_in_by": ["editor"], "moved_out_by": ["admin"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "stages": [{ "name": "Legal review", "enter": ["editor"], "leave": ["admin"] }] }
      """
    When Claude Desktop calls the tool "opencms_move_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Harbor opens}", "to": "Legal review" }
      """
    Then the tool call succeeds
    And the entry "Harbor opens" has the stage "Legal review"
    When Claude Desktop calls the tool "opencms_workflow_stages" with:
      """
      { "project": "Harbor Site", "action": "change", "stage": "Legal review", "name": "Legal sign-off" }
      """
    Then the tool's result contains:
      """
      { "stages": [{ "name": "Legal sign-off", "entries": 1 }] }
      """
    When Claude Desktop calls the tool "opencms_bulk" with:
      """
      { "project": "Harbor Site", "action": "move", "to": "approved", "entry_ids": ["{entry:Harbor opens}"] }
      """
    Then the tool's result contains:
      """
      { "summary": "1 approved" }
      """
    When Claude Desktop calls the tool "opencms_workflow_stages" with:
      """
      { "project": "Harbor Site", "action": "remove", "stage": "Legal sign-off" }
      """
    Then the tool's result contains:
      """
      { "stages": [], "workflow": [{ "name": "Draft" }, { "name": "In review" }, { "name": "Approved" }] }
      """

  Scenario: Doing one thing to many entries at once with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    When Claude Desktop calls the tool "opencms_bulk" with:
      """
      { "project": "Harbor Site", "action": "publish", "entry_ids": ["{entry:Harbor opens}", "{entry:Old news}"], "environments": ["production"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "summary": "2 published", "results": [{ "title": "Harbor opens", "ok": true }, { "title": "Old news", "ok": true }] }
      """
    And the entry "Harbor opens" is live in "production"
    When Claude Desktop calls the tool "opencms_bulk" with:
      """
      { "project": "Harbor Site", "action": "trash", "content_type": "press_release" }
      """
    Then the tool's result contains:
      """
      { "summary": "2 moved to the Trash" }
      """
    When Claude Desktop calls the tool "opencms_bulk" with:
      """
      { "project": "Harbor Site", "action": "delete_forever", "entry_ids": ["{entry:Old news}"] }
      """
    Then the tool's result contains:
      """
      { "summary": "1 deleted forever" }
      """
    And the entry "Old news" is gone for good
    When Claude Desktop calls the tool "opencms_bulk" with:
      """
      { "project": "Harbor Site", "action": "approve" }
      """
    Then the tool call fails saying "Give entry_ids, or content_type to pick the entries"

  Scenario: Looking in the Trash, restoring and emptying it with a tool
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    And "Olive Owner" has created a "Press release" entry titled "Old news"
    And "Olive Owner" has deleted the entry "Harbor opens"
    And "Olive Owner" has deleted the entry "Old news"
    When Claude Desktop calls the tool "opencms_trash" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 2, "retentionDays": 30, "canEmpty": true }
      """
    When Claude Desktop calls the tool "opencms_trash" with:
      """
      { "project": "Harbor Site", "action": "restore", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool call succeeds
    And the entry "Harbor opens" has the stage "draft"
    When Claude Desktop calls the tool "opencms_trash" with:
      """
      { "project": "Harbor Site", "action": "empty" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "deleted": 1 }
      """
    And the entry "Old news" is gone for good
    Given "Olive Owner" has deleted the entry "Harbor opens"
    When Claude Desktop calls the tool "opencms_trash" with:
      """
      { "project": "Harbor Site", "action": "delete_forever", "entry_id": "{entry:Harbor opens}" }
      """
    Then the tool call succeeds
    And the entry "Harbor opens" is gone for good

  Scenario: Removing a field from a content type and from the templates that print it, with a tool
    Given the project has a document template "Press kit" for "Press release" with layout:
      """
      [{ "type": "heading", "level": 1, "text": "{{title}}" }, { "type": "table", "path": "contacts", "alias": "row", "columns": [{ "header": "Name", "text": "{{row.name}}" }, { "header": "Email", "text": "{{row.email}}" }] }]
      """
    And "Olive Owner" has created a "Press release" entry with:
      """
      { "title": "Harbor opens", "contacts": [{ "name": "Ann", "email": "ann@harbor.example" }] }
      """
    When Claude Desktop calls the tool "opencms_update_content_type" with:
      """
      { "project": "Harbor Site", "uid": "press_release", "changes": { "schema": [
        { "uid": "title", "displayName": "Headline", "type": "text", "required": true },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [{ "uid": "name", "displayName": "Name", "type": "text", "required": true }] }
      ] } }
      """
    Then the tool call fails with:
      """
      { "status": 409, "details": { "code": "breaking_changes", "templateFields": [{ "path": "Contacts › Email", "entriesWithValue": 1 }] } }
      """
    When Claude Desktop calls the tool "opencms_update_content_type" with:
      """
      { "project": "Harbor Site", "uid": "press_release", "acknowledge_breaking_changes": true, "remove_from_templates": true, "changes": { "schema": [
        { "uid": "title", "displayName": "Headline", "type": "text", "required": true },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [{ "uid": "name", "displayName": "Name", "type": "text", "required": true }] }
      ] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Press kit" }
      """
    Then the tool's result contains:
      """
      { "version": 3, "layout": [{ "type": "heading" }, { "type": "table", "columns": [{ "header": "Name" }] }] }
      """

  Scenario: Saving block options as a group and updating a content type's fields to its new version with a tool
    Given the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "intro", "displayName": "Introduction", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "quote", "displayName": "Quote", "type": "text" }] }
        ] }
      ]
      """
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "create", "definition": { "title": "Content blocks", "blocks": [{ "uid": "text", "displayName": "Text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "multiline" }] }] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "use", "uid": "content_blocks", "content_type": "report", "blocks_field": "intro" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "content_blocks", "changes": { "blocks": [{ "uid": "text", "displayName": "Text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "multiline" }] }, { "uid": "table", "displayName": "Table", "type": "group", "fields": [{ "uid": "table", "displayName": "Table", "type": "table" }] }] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "updates", "uid": "content_blocks" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "version": 2, "contentTypes": [{ "uid": "report", "fields": [{ "label": "Introduction", "chain": ["intro"], "version": 1 }] }] }
      """
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "apply", "uid": "content_blocks", "fields": ["report.intro"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "updated": [{ "uid": "report", "fields": ["Introduction"] }] }
      """
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "detach", "content_type": "report", "blocks_field": "intro" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_block_groups" with:
      """
      { "project": "Harbor Site", "action": "delete", "uid": "content_blocks" }
      """
    Then the tool call succeeds

  Scenario: Removing fields from the templates when updating to a reusable block's version or saving a global field, with tools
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
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "apply", "uid": "quote" }
      """
    Then the tool call fails with:
      """
      { "status": 409, "details": { "code": "breaking_changes", "templateFields": [{ "path": "Story › Body › Quote › Author", "entriesWithValue": 1 }] } }
      """
    When Claude Desktop calls the tool "opencms_reusable_blocks" with:
      """
      { "project": "Harbor Site", "action": "apply", "uid": "quote", "acknowledge": true, "remove_from_templates": true }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Story kit" }
      """
    Then the tool's result contains:
      """
      { "version": 3, "layout": [{ "type": "heading" }, { "type": "repeat", "children": [{ "text": "{{b.text}}" }] }] }
      """
    When Claude Desktop calls the tool "opencms_global_fields" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "contact", "changes": { "schema": [{ "uid": "name", "displayName": "Name", "type": "text" }] } }
      """
    Then the tool call fails with:
      """
      { "status": 409, "details": { "code": "breaking_changes", "templateFields": [{ "path": "Person › Contact › Phone", "entriesWithValue": 1 }] } }
      """
    When Claude Desktop calls the tool "opencms_global_fields" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "contact", "acknowledge": true, "remove_from_templates": true, "changes": { "schema": [{ "uid": "name", "displayName": "Name", "type": "text" }] } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Card" }
      """
    Then the tool's result contains:
      """
      { "version": 3, "layout": [{ "type": "heading" }, { "type": "text", "text": "{{contact.name}}" }] }
      """

  Scenario: Changing and deleting a template with a tool
    Given the project has a document template "Press kit" for "Press release"
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Press kit", "action": "update", "changes": { "name": "Media kit" } }
      """
    Then the tool's result contains:
      """
      { "name": "Media kit", "version": 2 }
      """
    When Claude Desktop calls the tool "opencms_template" with:
      """
      { "project": "Harbor Site", "template": "Media kit", "action": "delete" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_templates" with:
      """
      { "project": "Harbor Site" }
      """
    Then the tool's result contains:
      """
      []
      """

  Scenario: Deleting an environment with a tool, only once confirmed
    Given "Olive Owner" has created a "Press release" entry titled "Harbor opens"
    When Claude Desktop calls the tool "opencms_environments" with:
      """
      { "project": "Harbor Site", "action": "create", "uid": "preview", "name": "Preview" }
      """
    Then the tool call succeeds
    Given the entry "Harbor opens" has been published to "preview"
    When Claude Desktop calls the tool "opencms_environments" with:
      """
      { "project": "Harbor Site", "action": "delete", "uid": "preview" }
      """
    Then the tool's result contains:
      """
      { "deleted": false, "publishedEntries": 1 }
      """
    And the entry "Harbor opens" is live in "preview"
    When Claude Desktop calls the tool "opencms_environments" with:
      """
      { "project": "Harbor Site", "action": "delete", "uid": "preview", "confirm": "preview" }
      """
    Then the entry "Harbor opens" isn't live anywhere

  Scenario: Making and revoking a delivery token with a tool
    When Claude Desktop calls the tool "opencms_delivery_tokens" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Harbor website" }
      """
    Then the tool's result contains:
      """
      { "name": "Harbor website", "environment": "production" }
      """
    And the tool's result "token" is remembered as "delivery token"
    When the website requests "/content-types"
    Then the request succeeds
    When Claude Desktop calls the tool "opencms_delivery_tokens" with:
      """
      { "project": "Harbor Site", "action": "revoke", "token": "Harbor website" }
      """
    Then the tool call succeeds
    When the website requests "/content-types"
    Then the request is refused with status 401

  Scenario: Setting up and testing a webhook with a tool
    Given a webhook receiver is listening
    When Claude Desktop calls the tool "opencms_webhooks" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Search index", "url": "{var:receiver url}", "events": ["entry.published", "asset.uploaded", "release.released"], "content_types": ["press_release"], "headers": { "X-Source": "mcp" } }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_webhooks" with:
      """
      { "project": "Harbor Site", "action": "test", "webhook": "Search index" }
      """
    And the job worker runs
    Then the receiver has received 1 request
    And the receiver's last request has header "X-Source" equal to "mcp"
    When Claude Desktop calls the tool "opencms_webhooks" with:
      """
      { "project": "Harbor Site", "action": "deliveries", "webhook": "Search index" }
      """
    Then the tool's result contains:
      """
      [{ "event": "ping", "status": "succeeded" }]
      """
    And the tool's result "0.id" is remembered as "mcp delivery id"
    When Claude Desktop calls the tool "opencms_webhooks" with:
      """
      { "project": "Harbor Site", "action": "retry_delivery", "webhook": "Search index", "delivery_id": "{var:mcp delivery id}" }
      """
    Then the tool call succeeds
    When the job worker runs
    Then the receiver has received 2 requests

  Scenario: Project settings, the audit log, the library and TypeScript types with tools
    When Claude Desktop calls the tool "opencms_settings" with:
      """
      { "action": "update_project", "project": "Harbor Site", "description": "The public site" }
      """
    Then the tool's result contains:
      """
      { "description": "The public site" }
      """
    When Claude Desktop calls the tool "opencms_settings" with:
      """
      { "action": "audit_log", "project": "Harbor Site", "limit": 1 }
      """
    Then the tool's result contains:
      """
      [{ "action": "project.updated" }]
      """
    When Claude Desktop calls the tool "opencms_library" with:
      """
      { "action": "save", "project": "Harbor Site", "kind": "content_type", "uid": "press_release" }
      """
    Then the tool's result contains:
      """
      { "uid": "press_release", "version": 1 }
      """
    When Claude Desktop calls the tool "opencms_types" with:
      """
      { "project": "Harbor Site", "out_dir": "{folder}" }
      """
    Then the tool call succeeds
    And Claude's folder has the file "harbor-site-types.ts"

  Scenario: Only org admins manage accounts, with a tool too
    When Claude Desktop calls the tool "opencms_users"
    Then the tool call fails saying "403"
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude Desktop calls the tool "opencms_users" with:
      """
      { "action": "create", "name": "Pat Person", "email": "pat.person@example.com", "password": "N3w-Password!" }
      """
    Then the tool's result contains:
      """
      { "name": "Pat Person", "orgRole": "member", "isActive": true }
      """

  Scenario: Letting someone sign in again with a tool
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    And a user "Mo Member"
    And "Mo Member" has got the password wrong 5 times
    When Claude Desktop calls the tool "opencms_users" with:
      """
      { "action": "unlock", "person": "Mo Member" }
      """
    Then the tool's result contains:
      """
      { "email": "mo.member@example.com", "signInLockedUntil": null }
      """
    And "Mo Member" can sign in again

  Scenario: Seeing and changing data retention with a tool (org admins)
    When Claude Desktop calls the tool "opencms_retention"
    Then the tool call fails saying "403"
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude Desktop calls the tool "opencms_retention"
    Then the tool's result contains:
      """
      { "settings": { "jobs": 7, "auditLog": null }, "historyKeptVersions": 20 }
      """
    When Claude Desktop calls the tool "opencms_retention" with:
      """
      { "action": "set", "settings": { "exports": 30, "auditLog": 365 } }
      """
    Then the tool's result contains:
      """
      { "settings": { "jobs": 7, "exports": 30, "auditLog": 365 } }
      """
    When Claude Desktop calls the tool "opencms_retention" with:
      """
      { "action": "set", "settings": { "auditLog": null } }
      """
    Then the tool's result contains:
      """
      { "settings": { "auditLog": null } }
      """

  Scenario: Reading notifications with a tool
    Given "Ava Author" is an author of the project
    And "Ava Author" has created a "Press release" entry titled "Harbor opens"
    And "Ava Author" has moved the entry "Harbor opens" to "in review"
    When Claude Desktop calls the tool "opencms_notifications"
    Then the tool's result contains:
      """
      [{ "text": "Ava Author submitted “Harbor opens” for review", "read": false }]
      """
    When Claude Desktop calls the tool "opencms_notifications" with:
      """
      { "action": "read", "all": true }
      """
    Then the tool's result contains:
      """
      { "marked": 1 }
      """
    And "Olive Owner" has 0 unread notifications

  Scenario: Seeing where you're signed in and signing out of other devices with a tool
    Given "Olive Owner" has signed in on the phone
    When Claude Desktop calls the tool "opencms_sessions"
    Then the tool call succeeds
    And the tool's result contains:
      """
      [
        { "device": "Safari on iPhone", "current": false },
        { "device": "Firefox on Linux", "current": false }
      ]
      """
    When Claude Desktop calls the tool "opencms_sessions" with:
      """
      { "action": "end", "session": "Safari on iPhone" }
      """
    Then the tool's result contains:
      """
      { "ended": 1, "device": "Safari on iPhone" }
      """
    And "Olive Owner" is signed out on the phone
    And "Olive Owner" is still signed in on the browser
    When Claude Desktop calls the tool "opencms_sessions" with:
      """
      { "action": "end_others" }
      """
    Then the tool's result contains:
      """
      { "ended": 1 }
      """
    And "Olive Owner" is signed out on the browser

  Scenario: Signing someone out everywhere with a tool
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    And a user "Mo Member"
    And "Mo Member" has signed in on the laptop
    When Claude Desktop calls the tool "opencms_users" with:
      """
      { "action": "sign_out", "person": "Mo Member" }
      """
    Then the tool's result contains:
      """
      { "email": "mo.member@example.com", "ended": 1 }
      """
    And "Mo Member" is signed out on the laptop
    And the audit log has "Ada Admin" signing "Mo Member" out everywhere

  Scenario: Giving someone a temporary password with a tool
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    And a user "Mo Member"
    And "Mo Member" has signed in on the laptop
    When Claude Desktop calls the tool "opencms_users" with:
      """
      { "action": "reset_password", "person": "Mo Member", "password": "Temp0rary-Pass!" }
      """
    Then the tool's result contains:
      """
      { "email": "mo.member@example.com", "mustChangePassword": true, "endedSessions": 1 }
      """
    And "Mo Member" is signed out on the laptop
    And "Mo Member" can sign in with "Temp0rary-Pass!"
    And the audit log has "Ada Admin" resetting the password of "Mo Member"

  Scenario: Reference documents for writing schemas and values
    When Claude Desktop calls the tool "opencms_reference" with:
      """
      { "topic": "content-model" }
      """
    Then the tool call succeeds
    And the tool's text starts with "# "

  Scenario: Invalid values come back to Claude as the tool's error, field by field
    When Claude Desktop calls the tool "opencms_create_entry" with:
      """
      { "project": "Harbor Site", "content_type": "press_release", "fields": { "title": "Harbor opens", "contacts": [{ "name": "Ada", "email": "not an email" }] } }
      """
    Then the tool call fails with:
      """
      { "status": 400, "details": { "code": "invalid_entry" } }
      """
    When "Olive Owner" sends GET "/api/projects/{project}/entries"
    Then the response contains:
      """
      { "total": 0 }
      """

  Scenario: A project the token's owner isn't in can't be found
    Given a team "Elsewhere"
    And a project "Secret Plans" in team "Elsewhere"
    When Claude Desktop calls the tool "opencms_content_types" with:
      """
      { "project": "Secret Plans" }
      """
    Then the tool call fails with:
      """
      { "status": 404 }
      """

  Scenario: A token that isn't valid is refused
    Given Claude has the token "gpat_not-a-real-token"
    When Claude Desktop calls the tool "opencms_list_projects"
    Then the tool call fails with:
      """
      { "status": 401 }
      """

  Scenario: Managing project taxonomies with a tool
    When Claude Desktop calls the tool "opencms_taxonomies" with:
      """
      { "project": "Harbor Site", "action": "create", "definition": { "name": "Topics", "terms": [{ "uid": "harbor", "name": "Harbor" }, { "uid": "ferries", "name": "Ferries", "parentUid": "harbor" }] } }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "uid": "topics", "name": "Topics", "version": 1 }
      """
    When Claude Desktop calls the tool "opencms_taxonomies" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "topics", "changes": { "name": "Harbor Topics" } }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "uid": "topics", "name": "Harbor Topics", "version": 2 }
      """
    When Claude Desktop calls the tool "opencms_taxonomies" with:
      """
      { "project": "Harbor Site", "uid": "topics" }
      """
    Then the tool's result contains:
      """
      { "uid": "topics", "name": "Harbor Topics", "version": 2 }
      """
    When Claude Desktop calls the tool "opencms_taxonomies" with:
      """
      { "project": "Harbor Site", "action": "delete", "uid": "topics" }
      """
    Then the tool call succeeds

  Scenario: A revoked token stops working at once
    Given "Olive Owner" has revoked Claude's token
    When Claude Desktop calls the tool "opencms_whoami"
    Then the tool call fails with:
      """
      { "status": 401 }
      """

  Scenario: When OpenCMS asks Claude to slow down, the tool waits and carries on
    Given the API allows 3 requests a minute
    And Claude has used up this minute's requests, which come back in 2 seconds
    When Claude Desktop calls the tool "opencms_whoami"
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "email": "olive.owner@example.com" }
      """
    And Claude waited about 2 seconds for OpenCMS

  Scenario: Configuring an environment Site URL and minting a preview token via MCP
    When Claude Desktop calls the tool "opencms_environments" with:
      """
      { "project": "Harbor Site", "action": "update", "uid": "staging", "base_url": "https://staging.example.com/" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "uid": "staging", "baseUrl": "https://staging.example.com" }
      """
    When Claude Desktop calls the tool "opencms_delivery_tokens" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Staging Preview", "environment": "staging", "preview": true }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Staging Preview", "environment": "staging", "preview": true }
      """

  Scenario: Before setup, Claude is told how to get a token
    Given Claude has no token
    When Claude Desktop calls the tool "opencms_whoami"
    Then the tool call fails saying "Access tokens"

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
    And Claude Desktop calls the tool "opencms_duplicate_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Engines}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "title": "Engines (copy)", "clearedUniqueFields": ["slug"] }
      """
    When Claude Desktop calls the tool "opencms_where_used" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Ada}" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 2 }
      """
    When Claude Desktop calls the tool "opencms_publish_check" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Engines}", "environment": "production" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "environment": "production", "summary": { "unpublished": 1, "publishable": 1 } }
      """
    When Claude Desktop calls the tool "opencms_publish_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Engines}", "environments": ["production"], "with_references": true }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "publishedReferences": [{ "title": "Ada" }] }
      """

  Scenario: Managing SSO providers and MFA status via MCP
    Given an org admin "Ada Admin"
    And "Ada Admin" has given Claude a personal access token
    When Claude Desktop calls the tool "opencms_mfa" with:
      """
      {}
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "enabled": false }
      """
    When Claude Desktop calls the tool "opencms_sso" with:
      """
      { "action": "create", "data": { "name": "Google Workspace", "slug": "google-ws", "preset": "google", "issuer": "https://accounts.google.com", "clientId": "g-1" } }
      """
    Then the tool call succeeds
    And the tool's result "id" is remembered as "mcp_sso"
    When Claude Desktop calls the tool "opencms_sso" with:
      """
      { "action": "list" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      [{ "slug": "google-ws" }]
      """
    When Claude Desktop calls the tool "opencms_sso" with:
      """
      { "action": "delete", "id": "{var:mcp_sso}" }
      """
    Then the tool call succeeds

  Scenario: Publishing and unpublishing specific languages through MCP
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
    When Claude Desktop calls the tool "opencms_publish_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Lighthouse}", "environments": ["production"], "locales": ["fr-fr"] }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "publishedLocales": { "production": ["fr-fr"] } }
      """
    When Claude Desktop calls the tool "opencms_publish_entry" with:
      """
      { "project": "Harbor Site", "entry_id": "{entry:Lighthouse}", "environments": ["production"], "locales": ["fr-fr"], "unpublish": true }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "published": [] }
      """

  Scenario: DAM upgrades via MCP: nested folders, asset metadata, and Asset Trash
    Given "Olive Owner" has uploaded the file "banner.png", 400 by 200 pixels
    When Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Brand" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_asset_folders" with:
      """
      { "project": "Harbor Site", "action": "create", "name": "Logos", "parent": "Brand" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "name": "Logos" }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "update", "asset": "banner.png", "tags": ["hero"], "copyright": "© 2026", "credit": "Ada", "focal_point": { "x": 0.3, "y": 0.6 } }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "tags": ["hero"], "copyright": "© 2026", "credit": "Ada", "focalPoint": { "x": 0.3, "y": 0.6 } }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "delete", "asset": "banner.png" }
      """
    Then the tool call succeeds
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "trash" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "total": 1 }
      """
    When Claude Desktop calls the tool "opencms_assets" with:
      """
      { "project": "Harbor Site", "action": "empty_trash" }
      """
    Then the tool call succeeds
    And the tool's result contains:
      """
      { "deleted": 1 }
      """

  Scenario: A tool the connector doesn't have
    When Claude Desktop calls the tool "opencms_make_coffee"
    Then the connector replies with the error -32602 "Unknown tool: opencms_make_coffee"

  Scenario: Messages the connector doesn't understand
    When Claude Desktop sends the OpenCMS connector the line:
      """
      { "jsonrpc": "2.0", "id": 7, "method": "resources/list" }
      """
    Then the connector replies with the error -32601 "Method not found: resources/list"
    When Claude Desktop sends the OpenCMS connector the line:
      """
      this isn't JSON
      """
    Then the connector replies with the error -32700 "Parse error"
