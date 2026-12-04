Feature: Rich text
  A rich text field holds formatted text: headings, bold and italic, lists, quotes, links,
  images from the asset library and draw.io diagrams. It's stored as the editor's JSON, never
  as HTML, and every save rebuilds it from what the app allows, so websites and documents only
  ever get content the app knows how to show safely.

  Markdown typed or pasted into the editor becomes formatting (pasting is specified against
  pastedMarkdown in packages/shared/src/markdownText.ts, which the editor runs).

  Background:
    Given a project "Newsroom" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Article" with fields:
      | uid   | name  | type      | required |
      | title | Title | text      | yes      |
      | body  | Body  | rich_text | yes      |
    And "Olive Owner" has created an "Article" entry titled "Welcome"

  Scenario: Formatting from the editor is kept
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Hello" }] },
        { "type": "paragraph", "content": [
          { "type": "text", "text": "Bold", "marks": [{ "type": "bold" }, { "type": "italic" }] },
          { "type": "hardBreak" },
          { "type": "text", "text": "write to us", "marks": [{ "type": "link", "attrs": { "href": "mailto:news@example.com" } }] }
        ] },
        { "type": "orderedList", "attrs": { "start": 3 }, "content": [
          { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "third" }] }] }
        ] },
        { "type": "blockquote", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Quoted" }] }] }
      ] } }
      """
    Then the request succeeds
    And the stored "body" of "Welcome" is:
      """
      { "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Hello" }] },
        { "type": "paragraph", "content": [
          { "type": "text", "text": "Bold", "marks": [{ "type": "bold" }, { "type": "italic" }] },
          { "type": "hardBreak" },
          { "type": "text", "text": "write to us", "marks": [{ "type": "link", "attrs": { "href": "mailto:news@example.com" } }] }
        ] },
        { "type": "orderedList", "attrs": { "start": 3 }, "content": [
          { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "third" }] }] }
        ] },
        { "type": "blockquote", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Quoted" }] }] }
      ] }
      """

  Scenario: Markdown pasted into the editor becomes formatting
    When someone pastes into the rich text editor:
      """
      ## Plan
      We **must** ship, see [the plan](https://example.com/plan).

      - Tea
      """
    Then the editor inserts:
      """
      [
        { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Plan" }] },
        { "type": "paragraph", "content": [
          { "type": "text", "text": "We " }, { "type": "text", "text": "must", "marks": [{ "type": "bold" }] },
          { "type": "text", "text": " ship, see " },
          { "type": "text", "text": "the plan", "marks": [{ "type": "link", "attrs": { "href": "https://example.com/plan" } }] },
          { "type": "text", "text": "." }
        ] },
        { "type": "bulletList", "content": [{ "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Tea" }] }] }] }
      ]
      """

  Scenario Outline: Other text pastes as the editor reads it
    When someone pastes "<text>" into the rich text editor, copied with the formatting "<html>"
    Then the editor pastes it as usual

    Examples:
      | text              | html                                  |
      | Price: 5 * 3 = 15 |                                       |
      | Some **bold**     | <p>Some <strong>**bold**</strong></p> |

  Scenario: Formatting and attributes the app doesn't know are dropped
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 1, "id": "top" }, "content": [{ "type": "text", "text": "Title" }] },
        { "type": "paragraph", "attrs": { "onclick": "alert(1)", "style": "color: red" }, "content": [
          { "type": "text", "text": "Hi", "marks": [
            { "type": "bold" }, { "type": "bold" }, { "type": "highlight", "attrs": { "color": "yellow" } },
            { "type": "link", "attrs": { "href": "https://example.com/", "target": "_blank", "onmouseover": "x()" } }
          ] }
        ] }
      ] } }
      """
    Then the request succeeds
    And the stored "body" of "Welcome" is:
      """
      { "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Title" }] },
        { "type": "paragraph", "content": [
          { "type": "text", "text": "Hi", "marks": [{ "type": "bold" }, { "type": "link", "attrs": { "href": "https://example.com/" } }] }
        ] }
      ] }
      """

  Scenario Outline: Links only go to web pages and email addresses
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "Click me", "marks": [{ "type": "link", "attrs": { "href": "<href>" } }] }] }
      ] } }
      """
    Then the request succeeds
    And the stored "body" of "Welcome" is:
      """
      { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Click me" }] }] }
      """

    Examples:
      | href                                    |
      | javascript:alert(document.cookie)       |
      | data:text/html;base64,PHNjcmlwdD4=      |
      | file:///etc/passwd                      |
      | ftp://files.example.com/report.pdf      |
      | https://example.com/a page with spaces  |

  Scenario Outline: Content the editor can't make is refused
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": <body> }
      """
    Then the field error at "body" says "<error>"

    Examples:
      | body                                                                                                     | error                                   |
      | { "type": "doc", "content": [{ "type": "iframe", "attrs": { "src": "https://evil.example" } }] }         | Unsupported content in rich text: iframe |
      | { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "script", "text": "x()" }] }] } | Unsupported content in rich text: script |
      | "<p>Hello</p>"                                                                                           | Not a rich text document                 |
      | { "type": "doc", "content": [{ "type": "image", "attrs": { "src": "https://example.com/cat.png" } }] }   | An image in the rich text has no file    |

  Scenario: An empty document is stored as nothing, and a required field needs text before review
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [{ "type": "paragraph" }, { "type": "paragraph", "content": [] }] } }
      """
    Then the request succeeds
    And the stored "body" of "Welcome" is empty
    When "Olive Owner" moves the entry "Welcome" to "in review"
    Then the field error at "body" says "Required"

  Scenario: Images come from the project's asset library, by id
    Given "Olive Owner" has uploaded the file "team.png"
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [
        { "type": "image", "attrs": { "assetId": "{var:team.png}", "alt": "Our team", "src": "https://evil.example/x.png", "width": 9999 } }
      ] } }
      """
    Then the request succeeds
    And the stored "body" of "Welcome" is:
      """
      { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:team.png}", "alt": "Our team" } }] }
      """

  Scenario Outline: An image in rich text must be one of the project's images
    Given "Olive Owner" has uploaded the file "handbook.pdf"
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "<asset>" } }] } }
      """
    Then the field error at "body" says "<error>"

    Examples:
      | asset                    | error                     |
      | {var:handbook.pdf}       | Choose an image           |
      | 0123456789abcdef01234567 | That file no longer exists |

  Scenario: Websites get the images' URLs with the text
    Given "Olive Owner" has uploaded the file "team.png"
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Launch", "body": { "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "Meet the team" }] },
        { "type": "image", "attrs": { "assetId": "{var:team.png}", "alt": "Our team" } }
      ] } }
      """
    And the entry "Launch" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/article/entries/{entry:Launch}"
    Then the response contains:
      """
      { "entry": { "fields": { "body": { "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "Meet the team" }] },
        { "type": "image", "attrs": { "assetId": "{var:team.png}", "alt": "Our team", "width": 64, "height": 48 } }
      ] } } } }
      """
    And the response's "entry.fields.body.content.1.attrs.url" is the public URL of "team.png"

  Scenario: Diagrams in the text are drawn when the entry is saved
    Given a draw.io diagram with a box "Start", remembered as "start"
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": "How it works:" }] },
        { "type": "diagram", "attrs": { "xml": "{var:start}", "id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "width": 1, "height": 1 } }
      ] } }
      """
    Then the request succeeds
    And the diagram at "body.content.1.attrs" of "Welcome" has its picture, 120 by 80 pixels
    And the entry "Welcome" comes with the picture of the diagram at "body.content.1.attrs"

  Scenario: A diagram draw.io can't read isn't saved
    Given a diagram draw.io can't read, remembered as "damaged"
    When "Olive Owner" saves the entry "Welcome" with:
      """
      { "title": "Welcome", "body": { "type": "doc", "content": [{ "type": "diagram", "attrs": { "xml": "{var:damaged}" } }] } }
      """
    Then the field error at "body" says "draw.io couldn’t read this diagram"

  Scenario: Rich text holds at most 20 diagrams
    When "Olive Owner" saves the entry "Welcome" with 21 diagrams in its "body"
    Then the field error at "body" says "Rich text can hold at most 20 diagrams"
