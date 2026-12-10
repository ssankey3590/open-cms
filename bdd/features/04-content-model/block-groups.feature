Feature: Block groups
  A block group is a set of block options (Text, Image, Table, Diagram…) saved once, which
  many modular blocks fields offer: the steps of one content type, or the content types of the
  whole project. A field that uses a group starts with the group's options and may add options
  of its own. Editing the group saves a new version and changes no content type by itself:
  owners see the fields on an older version and what the new one would change, then update the
  fields they choose. Changes that could affect their entries are confirmed first, and fields
  moved in the group take their values along.

  Background:
    Given a project "Website" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Ethan Editor | editor |
    And the project has a block group "Content blocks" with options:
      """
      [
        { "uid": "text", "displayName": "Text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "multiline" }] },
        { "uid": "image", "displayName": "Image", "type": "group", "fields": [{ "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } }] },
        { "uid": "table", "displayName": "Table", "type": "group", "fields": [{ "uid": "table", "displayName": "Table", "type": "table" }] }
      ]
      """

  Scenario: Every blocks field that uses the group offers its options, and may add its own
    When "Olive Owner" creates a content type titled "Report" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "intro", "displayName": "Introduction", "type": "blocks", "group": { "uid": "content_blocks", "version": 1 }, "blocks": [] },
        { "uid": "findings", "displayName": "Findings", "type": "blocks", "group": { "uid": "content_blocks", "version": 1 }, "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "quote", "displayName": "Quote", "type": "text" }] }
        ] }
      ]
      """
    Then the request succeeds with status 201
    And the blocks field "intro" of the content type "Report" offers "Text (group), Image (group), Table (group)"
    And the blocks field "findings" of the content type "Report" offers "Text (group), Image (group), Table (group), Quote"
    And the block group "Content blocks" is used by:
      | content type | field        | version | own options |
      | Report       | Introduction | 1       |             |
      | Report       | Findings     | 1       | Quote       |
    When "Olive Owner" saves a new "Report" entry with:
      """
      { "title": "Q1", "findings": [{ "_block": "text", "body": "Sales grew" }, { "_block": "quote", "quote": "Best quarter yet" }] }
      """
    Then the request succeeds with status 201

  Scenario: A field can't change the group's options on its own
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    When "Olive Owner" renames the option "text" of the blocks field "intro" of the content type "Report" to "Paragraph"
    Then the request succeeds
    And the blocks field "intro" of the content type "Report" offers "Text (group), Image (group), Table (group)"

  Scenario: Detaching a field keeps the options as its own
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    When "Olive Owner" detaches the blocks field "intro" of the content type "Report" from its block group
    Then the request succeeds
    And the blocks field "intro" of the content type "Report" offers "Text, Image, Table"
    And the block group "Content blocks" is used by:
      | content type | field    | version | own options |
      | Report       | Findings | 1       |             |

  Scenario: Adding an option to the group saves a new version and leaves the fields as they are
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    When "Olive Owner" adds the option "Diagram" with a diagram field to the block group "Content blocks"
    Then the request succeeds
    And the response contains:
      """
      { "uid": "content_blocks", "version": 2 }
      """
    And the content type "Report" is at version 1
    And the blocks field "intro" of the content type "Report" offers "Text (group), Image (group), Table (group)"

  Scenario: Owners see the fields on an older version and what the new one would change
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    And "Olive Owner" has added the option "Diagram" with a diagram field to the block group "Content blocks"
    When "Olive Owner" looks at what updating to the latest version of the block group "Content blocks" would change
    Then the request succeeds
    And updating the fields would change:
      | content type | fields                 | field        | change                     | breaking |
      | Report       | Introduction, Findings | Introduction | Block type "Diagram" added | no       |
      | Report       | Introduction, Findings | Findings     | Block type "Diagram" added | no       |

  Scenario: Updating gives the chosen fields the new version, and only them
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    And "Olive Owner" has added the option "Diagram" with a diagram field to the block group "Content blocks"
    When "Olive Owner" updates the field "findings" of "Report" to the latest version of the block group "Content blocks"
    Then the request succeeds
    And the content type "Report" is at version 2
    And the blocks field "findings" of the content type "Report" offers "Text (group), Image (group), Table (group), Diagram (group)"
    And the blocks field "intro" of the content type "Report" offers "Text (group), Image (group), Table (group)"
    And the history of the content type "Report" lists:
      | version | reason              | by          |
      | 2       | block_group_updated | Olive Owner |
      | 1       | created             | Olive Owner |
    And the block group "Content blocks" is used by:
      | content type | field        | version | own options |
      | Report       | Introduction | 1       |             |
      | Report       | Findings     | 2       |             |

  Scenario: Changes that could affect entries are confirmed, and moved fields take their values along
    Given the project has a content type "Report" whose fields "intro, findings" use the block group "Content blocks"
    And "Olive Owner" has created a "Report" entry with:
      """
      { "title": "Q1", "intro": [{ "_block": "text", "body": "Hello" }, { "_block": "table" }] }
      """
    And "Olive Owner" has saved the block group "Content blocks" with:
      """
      {
        "blocks": [
          { "uid": "text", "displayName": "Text", "type": "group", "fields": [
            { "uid": "content", "displayName": "Content", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "multiline" }] }
          ] },
          { "uid": "image", "displayName": "Image", "type": "group", "fields": [{ "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } }] }
        ],
        "moves": [{ "from": ["text", "body"], "to": ["text", "content", "body"] }]
      }
      """
    When "Olive Owner" updates the field "intro" of "Report" to the latest version of the block group "Content blocks"
    Then the save asks to confirm these changes:
      | field                 | change                                                                                                                                  |
      | Report › Introduction | Block type "Table" removed (uid "table"). Existing blocks of that type are kept in drafts, but must be removed before review or publishing. |
    And the content type "Report" is at version 1
    When "Olive Owner" confirms the block group update
    Then the request succeeds
    And the entry "Q1" holds exactly:
      """
      { "title": "Q1", "intro": [{ "_block": "text", "content": { "body": "Hello" } }, { "_block": "table", "table": null }] }
      """

  Scenario: A group that belongs to one content type is only for its fields
    Given the project has a content type "Report" whose fields "intro" use the block group "Content blocks"
    When "Olive Owner" creates a block group titled "Report options" for the content type "Report" with options:
      """
      [{ "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }]
      """
    Then the request succeeds with status 201
    When "Olive Owner" creates a content type titled "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "group": { "uid": "report_options", "version": 1 }, "blocks": [] }
      ]
      """
    Then the schema is refused with the issues:
      | path    | message                                                     |
      | 1.group | The block group "report_options" belongs to another content type |

  Scenario: A group in use can't be deleted
    Given the project has a content type "Report" whose fields "intro" use the block group "Content blocks"
    When "Olive Owner" deletes the block group "Content blocks"
    Then the request is refused with status 409 and code "in_use"
    When "Olive Owner" detaches the blocks field "intro" of the content type "Report" from its block group
    And "Olive Owner" deletes the block group "Content blocks"
    Then the request succeeds with status 204

  Scenario: Editors can see block groups but not change them or update fields
    When "Ethan Editor" looks at the block groups
    Then the request succeeds
    When "Ethan Editor" creates a block group titled "Mine" with options:
      """
      [{ "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "note", "displayName": "Note", "type": "text" }] }]
      """
    Then the request is refused with status 403
