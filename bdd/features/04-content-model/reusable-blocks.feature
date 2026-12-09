Feature: Reusable blocks
  A reusable block is a block type defined once for the whole project, such as a media panel
  with an image, a caption and a diagram, that the modular blocks fields of many content types
  offer. A content type holds the version of the block it was given. Editing the block saves a
  new version and changes no content type by itself: owners see what the new version would
  change in each content type that uses it, then update the ones they choose. Changes that could
  affect their entries are confirmed first, and fields moved in the block take their values along.

  Background:
    Given a project "Website" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Ethan Editor | editor |
    And the project has a reusable block "Media panel" with fields:
      """
      [
        { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
        { "uid": "caption", "displayName": "Caption", "type": "text" },
        { "uid": "diagram", "displayName": "Diagram", "type": "diagram" }
      ]
      """

  Scenario: A modular blocks field offers a reusable block, and entries fill it in like any block
    When "Olive Owner" creates a content type titled "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "blocks": [
          { "uid": "media", "displayName": "Media", "type": "group", "fields": [], "source": { "uid": "media_panel", "version": 1 } }
        ] }
      ]
      """
    Then the request succeeds with status 201
    And the block type "body.media" of the content type "Article" has the fields "image, caption, diagram"
    And the reusable block "Media panel" is used by:
      | content type | block type   | version |
      | Article      | Body › Media | 1       |
    When "Olive Owner" saves a new "Article" entry with:
      """
      { "title": "Launch", "body": [{ "_block": "media", "caption": "Our new office" }] }
      """
    Then the request succeeds with status 201
    And the entry "Launch" holds exactly:
      """
      { "title": "Launch", "body": [{ "_block": "media", "caption": "Our new office", "diagram": null }] }
      """

  Scenario: Editing a reusable block saves a new version and leaves the content types as they are
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    When "Olive Owner" saves the reusable block "Media panel" with fields:
      """
      [
        { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
        { "uid": "caption", "displayName": "Caption", "type": "text" },
        { "uid": "diagram", "displayName": "Diagram", "type": "diagram" },
        { "uid": "credit", "displayName": "Credit", "type": "text" }
      ]
      """
    Then the request succeeds
    And the response contains:
      """
      { "uid": "media_panel", "version": 2 }
      """
    And the content type "Article" is at version 1
    And the block type "body.media_panel" of the content type "Article" has the fields "image, caption, diagram"
    And the reusable block "Media panel" is used by:
      | content type | block type         | version |
      | Article      | Body › Media panel | 1       |

  Scenario: Owners see what the new version would change in each content type before updating
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    And the project has a content type "Guide" with the reusable block "Media panel" as a block type
    And "Olive Owner" has saved the reusable block "Media panel" with fields:
      """
      [
        { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
        { "uid": "diagram", "displayName": "Diagram", "type": "diagram" },
        { "uid": "credit", "displayName": "Credit", "type": "text" }
      ]
      """
    When "Olive Owner" looks at what updating to the latest version of the reusable block "Media panel" would change
    Then the request succeeds
    And updating would change:
      | content type | field                        | change                                                | breaking |
      | Article      | Body › Media panel › Caption | Removed (uid "caption"). Existing values will be hidden. | yes      |
      | Article      | Body › Media panel › Credit  | Added                                                 | no       |
      | Guide        | Body › Media panel › Caption | Removed (uid "caption"). Existing values will be hidden. | yes      |
      | Guide        | Body › Media panel › Credit  | Added                                                 | no       |

  Scenario: Updating gives the chosen content types the new version, and only them
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    And the project has a content type "Guide" with the reusable block "Media panel" as a block type
    And "Olive Owner" has saved the reusable block "Media panel" with fields:
      """
      [
        { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
        { "uid": "caption", "displayName": "Caption", "type": "text" },
        { "uid": "diagram", "displayName": "Diagram", "type": "diagram" },
        { "uid": "credit", "displayName": "Credit", "type": "text" }
      ]
      """
    When "Olive Owner" updates "Article" to the latest version of the reusable block "Media panel"
    Then the request succeeds
    And the content type "Article" is at version 2
    And the block type "body.media_panel" of the content type "Article" has the fields "image, caption, diagram, credit"
    And the content type "Guide" is at version 1
    And the history of the content type "Article" lists:
      | version | reason                 | by          |
      | 2       | reusable_block_updated | Olive Owner |
      | 1       | created                | Olive Owner |
    And the reusable block "Media panel" is used by:
      | content type | block type         | version |
      | Article      | Body › Media panel | 2       |
      | Guide        | Body › Media panel | 1       |

  Scenario: Changes that could affect entries are confirmed before updating
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    And "Olive Owner" has saved the reusable block "Media panel" with fields:
      """
      [
        { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
        { "uid": "diagram", "displayName": "Diagram", "type": "diagram" }
      ]
      """
    When "Olive Owner" updates "Article" to the latest version of the reusable block "Media panel"
    Then the save asks to confirm these changes:
      | field                                  | change                                                |
      | Article › Body › Media panel › Caption | Removed (uid "caption"). Existing values will be hidden. |
    And the content type "Article" is at version 1
    When "Olive Owner" confirms the update
    Then the request succeeds
    And the content type "Article" is at version 2

  Scenario: Fields moved in the reusable block take their values along when a content type is updated
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Launch", "body": [{ "_block": "media_panel", "caption": "Our new office" }] }
      """
    And "Olive Owner" has saved the reusable block "Media panel" with:
      """
      {
        "fields": [
          { "uid": "image", "displayName": "Image", "type": "asset", "options": { "kind": "image" } },
          { "uid": "details", "displayName": "Details", "type": "group", "fields": [{ "uid": "caption", "displayName": "Caption", "type": "text" }] },
          { "uid": "diagram", "displayName": "Diagram", "type": "diagram" }
        ],
        "moves": [{ "from": ["caption"], "to": ["details", "caption"] }]
      }
      """
    When "Olive Owner" updates "Article" to the latest version of the reusable block "Media panel"
    Then the request succeeds
    And the entry "Launch" holds exactly:
      """
      { "title": "Launch", "body": [{ "_block": "media_panel", "details": { "caption": "Our new office" }, "diagram": null }] }
      """

  Scenario: A content type can't change the fields of a reusable block itself
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    When "Olive Owner" saves the content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "blocks": [
          { "uid": "media_panel", "displayName": "Pictures", "type": "group", "fields": [{ "uid": "other", "displayName": "Other", "type": "text" }],
            "source": { "uid": "media_panel", "version": 1 } }
        ] }
      ]
      """
    Then the request succeeds
    And the block type "body.media_panel" of the content type "Article" has the fields "image, caption, diagram"
    When "Olive Owner" saves the content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "body", "displayName": "Body", "type": "blocks", "blocks": [
          { "uid": "media_panel", "displayName": "Pictures", "type": "group", "fields": [{ "uid": "other", "displayName": "Other", "type": "text" }],
            "source": { "uid": "media_panel", "version": 9 } }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path              | message                                                 |
      | 1.blocks.0.source | There’s no version 9 of the reusable block "media_panel" |

  Scenario: A reusable block holds what a block type can, apart from global fields and translations
    When "Olive Owner" creates a reusable block titled "Contact card" with fields:
      """
      [
        { "uid": "name", "displayName": "Name", "type": "text", "localized": true },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" },
        { "uid": "notes", "displayName": "Notes", "type": "blocks", "blocks": [
          { "uid": "note", "displayName": "Note", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] }
        ] }
      ]
      """
    Then the schema is refused with the issues:
      | path             | message                                                                     |
      | 0.localized      | Only top-level fields can be translatable; make the group translatable instead |
      | 1.globalFieldUid | A reusable block can’t contain a global field                                |
      | 2.type           | A block can’t contain another blocks field                                   |

  Scenario: A reusable block in use can't be deleted
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    When "Olive Owner" deletes the reusable block "Media panel"
    Then the request is refused with status 409
    And the error message contains "Used by Article. Remove it from those content types first."
    When "Olive Owner" deletes the content type "Article"
    And "Olive Owner" deletes the reusable block "Media panel"
    Then the request succeeds with status 204

  Scenario: A save based on an older version is refused
    Given "Olive Owner" has saved the reusable block "Media panel" with fields:
      """
      [{ "uid": "caption", "displayName": "Caption", "type": "text" }]
      """
    When "Olive Owner" saves the reusable block "Media panel" with:
      """
      { "version": 1, "fields": [{ "uid": "image", "displayName": "Image", "type": "asset" }] }
      """
    Then the request is refused with status 409 and code "stale_version"
    And the error message contains "changed by someone else"

  Scenario: Only people who may manage reusable blocks change them
    Given the project has a content type "Article" with the reusable block "Media panel" as a block type
    When "Ethan Editor" creates a reusable block titled "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "multiline" }]
      """
    Then the request is refused with status 403
    When "Ethan Editor" updates "Article" to the latest version of the reusable block "Media panel"
    Then the request is refused with status 403
    When "Ethan Editor" looks at the reusable blocks
    Then the request succeeds
    And the response contains:
      """
      [{ "uid": "media_panel", "title": "Media panel", "version": 1 }]
      """
    When "Olive Owner" creates a reusable block titled "Quote" with fields:
      """
      [{ "uid": "text", "displayName": "Text", "type": "multiline" }]
      """
    Then the request succeeds with status 201
    And the response contains:
      """
      { "uid": "quote", "title": "Quote", "version": 1 }
      """
