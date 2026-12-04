Feature: Moving fields with their values
  In the builder, a field can be dragged into a group or out of one. The save says which fields
  moved (from the uids where each was saved to where it is now), and every entry's values move
  with them: in the entry, its history and its published copies. Moving a field out of a list
  can only take the first item's value, so that is confirmed first.

  Background:
    Given a project "Website" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "phase", "displayName": "Phase", "type": "text" },
        { "uid": "details", "displayName": "Details", "type": "group", "fields": [
          { "uid": "owner", "displayName": "Owner", "type": "text" },
          { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
        ] },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "email", "displayName": "Email", "type": "text" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Plan" entry with:
      """
      {
        "title": "Harbor", "phase": "Build",
        "details": { "owner": "Ada", "more": { "note": "n" } },
        "contacts": [{ "name": "Grace", "email": "grace@example.com" }, { "name": "Alan", "email": "alan@example.com" }]
      }
      """

  Scenario: Moving fields into groups takes their values along, with nothing to confirm
    When "Olive Owner" saves the content type "Plan" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "phase", "displayName": "Phase", "type": "text" },
            { "uid": "more", "displayName": "More", "type": "group", "fields": [
              { "uid": "note", "displayName": "Note", "type": "text" },
              { "uid": "owner", "displayName": "Owner", "type": "text" }
            ] }
          ] },
          { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
            { "uid": "name", "displayName": "Name", "type": "text" },
            { "uid": "email", "displayName": "Email", "type": "text" }
          ] }
        ],
        "moves": [
          { "from": ["phase"], "to": ["details", "phase"] },
          { "from": ["details", "owner"], "to": ["details", "more", "owner"] }
        ]
      }
      """
    Then the request succeeds
    And the entry "Harbor" holds exactly:
      """
      {
        "title": "Harbor",
        "details": { "phase": "Build", "more": { "note": "n", "owner": "Ada" } },
        "contacts": [{ "name": "Grace", "email": "grace@example.com" }, { "name": "Alan", "email": "alan@example.com" }]
      }
      """
    And the entry "Harbor" is at version 2
    And the latest version in the history of the entry "Harbor" is "moved"

  Scenario: The same change without the move is a removal to confirm
    When "Olive Owner" saves the content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "details", "displayName": "Details", "type": "group", "fields": [
          { "uid": "owner", "displayName": "Owner", "type": "text" },
          { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] },
          { "uid": "phase", "displayName": "Phase", "type": "text" }
        ] },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "email", "displayName": "Email", "type": "text" }
        ] }
      ]
      """
    Then the save asks to confirm these changes:
      | field | change                                                 |
      | Phase | Removed (uid "phase"). Existing values will be hidden. |

  Scenario: Moving a field out of a list takes the first item's value, once confirmed
    When "Olive Owner" saves the content type "Plan" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "phase", "displayName": "Phase", "type": "text" },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "owner", "displayName": "Owner", "type": "text" },
            { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
          ] },
          { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
            { "uid": "name", "displayName": "Name", "type": "text" }
          ] },
          { "uid": "email", "displayName": "Email", "type": "text" }
        ],
        "moves": [{ "from": ["contacts", "email"], "to": ["email"] }]
      }
      """
    Then the save asks to confirm these changes:
      | field | change                                                                                                                       |
      | Email | Moved from Contacts › Email, out of the list Contacts: the first item's value moves with it; the other items' values are hidden. |
    When "Olive Owner" confirms the changes
    Then the request succeeds
    And the entry "Harbor" holds exactly:
      """
      {
        "title": "Harbor", "phase": "Build", "email": "grace@example.com",
        "details": { "owner": "Ada", "more": { "note": "n" } },
        "contacts": [{ "name": "Grace" }, { "name": "Alan", "email": "alan@example.com" }]
      }
      """

  Scenario: Moving a field into a list puts each entry's value in the first item
    Given "Olive Owner" has created a "Plan" entry with:
      """
      { "title": "Lighthouse", "phase": "Plan" }
      """
    When "Olive Owner" saves the content type "Plan" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "owner", "displayName": "Owner", "type": "text" },
            { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
          ] },
          { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
            { "uid": "name", "displayName": "Name", "type": "text" },
            { "uid": "email", "displayName": "Email", "type": "text" },
            { "uid": "phase", "displayName": "Phase", "type": "text" }
          ] }
        ],
        "moves": [{ "from": ["phase"], "to": ["contacts", "phase"] }]
      }
      """
    Then the request succeeds
    And the entry "Harbor" holds:
      """
      { "contacts": [{ "name": "Grace", "email": "grace@example.com", "phase": "Build" }, { "name": "Alan", "email": "alan@example.com" }] }
      """
    And the entry "Lighthouse" holds exactly:
      """
      { "title": "Lighthouse", "contacts": [{ "phase": "Plan" }] }
      """

  Scenario: Published copies follow the move
    Given the entry "Harbor" has been published to "production"
    And a delivery token for the "production" environment
    When "Olive Owner" saves the content type "Plan" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "owner", "displayName": "Owner", "type": "text" },
            { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] },
            { "uid": "phase", "displayName": "Phase", "type": "text" }
          ] },
          { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
            { "uid": "name", "displayName": "Name", "type": "text" },
            { "uid": "email", "displayName": "Email", "type": "text" }
          ] }
        ],
        "moves": [{ "from": ["phase"], "to": ["details", "phase"] }]
      }
      """
    And the website requests "/content-types/plan/entries/{entry:Harbor}"
    Then the response contains:
      """
      { "entry": { "fields": { "details": { "owner": "Ada", "phase": "Build" } } } }
      """

  Scenario Outline: Moves that don't fit the schemas are refused
    When "Olive Owner" saves the content type "Plan" with:
      """
      {
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "owner", "displayName": "Owner", "type": "text" },
            { "uid": "more", "displayName": "More", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] },
            { "uid": "phase", "displayName": "Phase", "type": "number" }
          ] },
          { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
            { "uid": "name", "displayName": "Name", "type": "text" },
            { "uid": "email", "displayName": "Email", "type": "text" }
          ] }
        ],
        "moves": [{ "from": <from>, "to": <to> }],
        "acknowledgeBreakingChanges": true
      }
      """
    Then the request is refused with status 400 and code "invalid_moves"
    And the response contains:
      """
      { "details": { "problems": ["<problem>"] } }
      """

    Examples:
      | from                 | to                   | problem                                               |
      | ["nope"]             | ["title"]            | nope → title: there's no field nope to move           |
      | ["phase"]            | ["details", "nowhere"] | phase → details.nowhere: there's no field details.nowhere to move it to |
      | ["phase"]            | ["details", "phase"] | phase → details.phase: it would change type on the way |
      | ["details", "owner"] | ["title"]            | details.owner → title: title is already a field       |

  Scenario: Moving a field inside a global field moves values wherever it's used
    Given the project has a global field "Address" with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "zip", "displayName": "ZIP code", "type": "text" },
        { "uid": "postal", "displayName": "Postal", "type": "group", "fields": [{ "uid": "box", "displayName": "Box", "type": "text" }] }
      ]
      """
    And the project has a content type "Office" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" },
        { "uid": "branches", "displayName": "Branches", "type": "group", "multiple": true, "fields": [
          { "uid": "where", "displayName": "Where", "type": "global_field", "globalFieldUid": "address" }
        ] }
      ]
      """
    And "Olive Owner" has created a "Office" entry with:
      """
      { "title": "HQ", "address": { "street": "Main", "zip": "0150" }, "branches": [{ "where": { "zip": "9000" } }, { "where": { "street": "South" } }] }
      """
    When "Olive Owner" saves the global field "Address" with:
      """
      {
        "schema": [
          { "uid": "street", "displayName": "Street", "type": "text" },
          { "uid": "postal", "displayName": "Postal", "type": "group", "fields": [
            { "uid": "box", "displayName": "Box", "type": "text" },
            { "uid": "zip", "displayName": "ZIP code", "type": "text" }
          ] }
        ],
        "moves": [{ "from": ["zip"], "to": ["postal", "zip"] }]
      }
      """
    Then the request succeeds
    And the entry "HQ" holds exactly:
      """
      {
        "title": "HQ", "address": { "street": "Main", "postal": { "zip": "0150" } },
        "branches": [{ "where": { "postal": { "zip": "9000" } } }, { "where": { "street": "South" } }]
      }
      """
    And the latest version in the history of the entry "HQ" is "moved"

  Scenario: Moving a field inside a team section moves the values of its pages
    Given a team "Reports team" with members:
      | name        | role  |
      | Olive Owner | admin |
    And a project "Reports" in team "Reports team" with members:
      | name        | role  |
      | Olive Owner | owner |
    And "Olive Owner" has added the team section "Risks" with fields:
      """
      [
        { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
        { "uid": "owner", "displayName": "Owner", "type": "text" },
        { "uid": "details", "displayName": "Details", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }
      ]
      """
    And the project has a content type "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "pages", "displayName": "Pages", "type": "blocks", "library": true, "blocks": [] }
      ]
      """
    And "Olive Owner" has created a "Report" entry with:
      """
      { "title": "Q1", "pages": [{ "_block": "risks", "title": "Flood", "owner": "Ada", "details": { "note": "n" } }] }
      """
    When "Olive Owner" moves fields in the team section "Risks" with:
      """
      {
        "fields": [
          { "uid": "title", "displayName": "Page title", "type": "text", "required": true },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [
            { "uid": "note", "displayName": "Note", "type": "text" },
            { "uid": "owner", "displayName": "Owner", "type": "text" }
          ] }
        ],
        "moves": [{ "from": ["owner"], "to": ["details", "owner"] }]
      }
      """
    Then the request succeeds
    And the entry "Q1" holds exactly:
      """
      { "title": "Q1", "pages": [{ "_block": "risks", "title": "Flood", "details": { "note": "n", "owner": "Ada" } }] }
      """
