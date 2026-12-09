Feature: Captions
  Every picture in an entry can have a caption: the image in an image field (each image, in a
  list of them), a diagram field's diagram, and each image and diagram in rich text. The
  caption is one line of text, saved with the picture, printed under it in documents and sent
  with it to websites. An image's value is its file's id, or { "assetId", "caption" } once it
  has a caption.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Page" with fields:
      | uid     | name    | type      | required | options           | multiple |
      | title   | Title   | text      | yes      |                   |          |
      | photo   | Photo   | asset     |          | {"kind": "image"} |          |
      | gallery | Gallery | asset     |          | {"kind": "image"} | yes      |
      | flow    | Flow    | diagram   |          |                   |          |
      | body    | Body    | rich_text |          |                   |          |
    And the project has an image asset "harbor.png" of 40 by 30 pixels
    And the project has an image asset "ferry.png" of 40 by 30 pixels
    And a draw.io diagram with a box "Start", remembered as "start"

  Scenario: An image keeps its caption, on one line
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "  The new pier\n at dawn " } }
      """
    Then the entry "Harbor opens" holds:
      """
      { "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier at dawn" } }
      """

  Scenario: An image without a caption is saved as its file alone
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": " " } }
      """
    Then the entry "Harbor opens" holds:
      """
      { "photo": "{var:harbor.png}" }
      """

  Scenario: Each image in a list has a caption of its own
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "gallery": [{ "assetId": "{var:harbor.png}", "caption": "The pier" }, "{var:ferry.png}"] }
      """
    Then the entry "Harbor opens" holds:
      """
      { "gallery": [{ "assetId": "{var:harbor.png}", "caption": "The pier" }, "{var:ferry.png}"] }
      """

  Scenario: Diagrams keep their caption
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "flow": { "xml": "{var:start}", "caption": "How boarding works" } }
      """
    Then the entry "Harbor opens" holds:
      """
      { "flow": { "xml": "{var:start}", "caption": "How boarding works", "width": 120, "height": 80 } }
      """

  Scenario: Images and diagrams in rich text keep their captions
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "body": { "type": "doc", "content": [
        { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier", "caption": "The pier at dawn" } },
        { "type": "diagram", "attrs": { "xml": "{var:start}", "caption": "How boarding works" } }
      ] } }
      """
    Then the entry "Harbor opens" holds:
      """
      { "body": { "type": "doc", "content": [
        { "type": "image", "attrs": { "assetId": "{var:harbor.png}", "alt": "The pier", "caption": "The pier at dawn" } },
        { "type": "diagram", "attrs": { "xml": "{var:start}", "caption": "How boarding works" } }
      ] } }
      """

  Scenario Outline: A caption is a line of text
    Given "Eddie Editor" has created a "Page" entry titled "Harbor opens"
    When "Eddie Editor" saves the entry "Harbor opens" with:
      """
      { "title": "Harbor opens", "<field>": <value> }
      """
    Then the field error at "<field>" says "<error>"

    Examples:
      | field | value                                                                                    | error                                            |
      | photo | { "assetId": "{var:harbor.png}", "caption": 3 }                                          | A caption is text                                |
      | flow  | { "xml": "{var:start}", "caption": ["How"] }                                             | A caption is text                                |
      | body  | { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:harbor.png}", "caption": {} } }] } | An image in the rich text: A caption is text |
      | photo | { "caption": "The pier" }                                                                | Choose a file                                    |

  Scenario: Captions are printed under their pictures in PDF and Word documents
    Given "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" },
        "flow": { "xml": "{var:start}", "caption": "How boarding works" },
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:ferry.png}", "alt": "Ferry", "caption": "The morning ferry" } }] } }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as PDF
    And the job worker runs
    Then the exported PDF shows "The new pier"
    And the exported PDF shows "How boarding works"
    And the exported PDF shows "The morning ferry"
    When "Eddie Editor" exports the entry "Harbor opens" as Word
    And the job worker runs
    Then the exported Word document shows "The new pier"
    And the exported Word document shows "How boarding works"
    And the exported Word document shows "The morning ferry"

  Scenario: A picture's own caption is printed in place of the template's
    Given the project has a document template "Poster" for "Page" with layout:
      """
      [{ "type": "image", "path": "photo", "caption": "Front of {{title}}" }, { "type": "image", "path": "flow", "caption": "Figure 2" }]
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": "{var:harbor.png}", "flow": { "xml": "{var:start}", "caption": "How boarding works" } }
      """
    When "Eddie Editor" exports the entry "Harbor opens" as PDF with the template "Poster"
    And the job worker runs
    Then the exported PDF shows "Front of Harbor opens"
    And the exported PDF shows "How boarding works"
    And the exported PDF doesn't show "Figure 2"

  Scenario: Websites get every picture's caption
    Given "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" }, "gallery": ["{var:ferry.png}"],
        "flow": { "xml": "{var:start}", "caption": "How boarding works" },
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:ferry.png}", "alt": "Ferry", "caption": "The morning ferry" } }] } }
      """
    And the entry "Harbor opens" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/page/entries/{entry:Harbor opens}"
    Then the response contains:
      """
      { "entry": { "fields": {
        "photo": { "id": "{var:harbor.png}", "filename": "harbor.png", "caption": "The new pier" },
        "gallery": [{ "id": "{var:ferry.png}", "caption": "" }],
        "flow": { "xml": "{var:start}", "caption": "How boarding works", "image": { "width": 120, "height": 80 } },
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:ferry.png}", "alt": "Ferry", "caption": "The morning ferry" } }] }
      } } }
      """

  Scenario: Websites get the captions through GraphQL too
    Given "Olive Owner" has created a "Page" entry with:
      """
      { "title": "Harbor opens", "photo": { "assetId": "{var:harbor.png}", "caption": "The new pier" }, "flow": { "xml": "{var:start}", "caption": "How boarding works" } }
      """
    And the entry "Harbor opens" has been published to "production"
    And a delivery token for the "production" environment
    When the website sends the GraphQL query:
      """
      { pageList { items { fields { photo { filename caption } flow { caption } } } } }
      """
    Then the GraphQL data contains:
      """
      { "pageList": { "items": [{ "fields": { "photo": { "filename": "harbor.png", "caption": "The new pier" }, "flow": { "caption": "How boarding works" } } }] } }
      """
