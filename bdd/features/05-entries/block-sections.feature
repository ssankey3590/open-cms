Feature: Sections in long modular blocks lists
  A modular blocks field can hold many blocks. So that editing stays quick, the entry editor
  shows a long list one section at a time and only loads the blocks of the section shown.
  Block types marked "Start new section" (in the content type, or in a block group) start a
  new section at each of their blocks, named by the block's title; without them, the list is
  shown ten blocks at a time. A section longer than ten blocks is shown in parts of ten, so
  the editor never loads more than ten blocks at once. Sections only change what the editor
  shows: every block is kept, saved and checked as before.

  Background:
    Given a project "Website" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Ethan Editor | editor |
    And the project has a block group "Article blocks" with options:
      """
      [
        { "uid": "h1", "displayName": "H1 header", "type": "group", "titleField": "text", "startsSection": true, "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] },
        { "uid": "h2", "displayName": "H2 header", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "text" }] },
        { "uid": "para", "displayName": "Body text", "type": "group", "fields": [{ "uid": "body", "displayName": "Body", "type": "multiline", "required": true }] }
      ]
      """

  Scenario: A block group's option that starts a section does so in every field that uses it
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    Then in the blocks field "intro" of the content type "Article", the options that start a section are "H1 header"

  Scenario: Owners mark the field's own block types as starting a section
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    When "Olive Owner" marks the option "H2 header" of the blocks field "intro" of the content type "Article" as starting a section
    Then the request succeeds
    And in the blocks field "intro" of the content type "Article", the options that start a section are "H1 header, H2 header"

  Scenario: The editor splits the blocks at each block that starts a section
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    And "Ethan Editor" has created an "Article" entry with:
      """
      { "title": "Guide", "intro": [
        { "_block": "para", "body": "Welcome" },
        { "_block": "h1", "text": "Getting started" }, { "_block": "h2", "text": "Install" }, { "_block": "para", "body": "Run it" },
        { "_block": "h1", "text": "" }, { "_block": "para", "body": "" }
      ] }
      """
    When the editor shows the field "intro" of the entry "Guide"
    Then the field is shown in sections:
      | section         | blocks | problems |
      | Opening blocks  | 1–1    | no       |
      | Getting started | 2–4    | no       |
      | H1 header       | 5–6    | yes      |

  Scenario: Without section starts, a long list is shown ten blocks at a time
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    And "Ethan Editor" has created an "Article" entry titled "Long read" with 23 "para" blocks in "intro"
    When the editor shows the field "intro" of the entry "Long read"
    Then the field is shown in sections:
      | section       | blocks | problems |
      | Blocks 1–10   | 1–10   | no       |
      | Blocks 11–20  | 11–20  | no       |
      | Blocks 21–23  | 21–23  | no       |

  Scenario: A section longer than ten blocks is shown in parts of ten
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    And "Ethan Editor" has created an "Article" entry titled "Handbook" with these blocks in "intro":
      | block | count | text            |
      | para  | 12    |                 |
      | h1    | 1     | Getting started |
      | para  | 20    |                 |
      | h1    | 1     | Wrap-up         |
      | para  | 1     |                 |
    When the editor shows the field "intro" of the entry "Handbook"
    Then the field is shown in sections:
      | section                      | blocks | problems |
      | Opening blocks, part 1 of 2  | 1–10   | no       |
      | Opening blocks, part 2 of 2  | 11–12  | no       |
      | Getting started, part 1 of 3 | 13–22  | no       |
      | Getting started, part 2 of 3 | 23–32  | no       |
      | Getting started, part 3 of 3 | 33–33  | no       |
      | Wrap-up                      | 34–35  | no       |

  Scenario: Sections change nothing about what is saved or checked
    Given the project has a content type "Article" whose fields "intro" use the block group "Article blocks"
    And "Ethan Editor" has created an "Article" entry with:
      """
      { "title": "Guide", "intro": [{ "_block": "h1", "text": "One" }, { "_block": "para", "body": "" }, { "_block": "h1", "text": "Two" }, { "_block": "para", "body": "Done" }] }
      """
    When "Ethan Editor" moves the entry "Guide" to "in review"
    Then the request is refused with status 400
    And the entry "Guide" holds exactly:
      """
      { "title": "Guide", "intro": [{ "_block": "h1", "text": "One" }, { "_block": "para", "body": "" }, { "_block": "h1", "text": "Two" }, { "_block": "para", "body": "Done" }] }
      """
