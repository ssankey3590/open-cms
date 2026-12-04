Feature: Diagrams
  A diagram field holds a draw.io diagram: its XML, as a .drawio file holds it. When an entry is
  saved, the server draws each new diagram's picture once for the project and records it in the
  value, so the form, previews, documents and websites all show the same picture. A diagram
  draw.io can't read is refused, so nothing is saved that couldn't be shown.

  Background:
    Given a project "Operations" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Sam Subscriber | subscriber |
    And the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And a draw.io diagram with a box "Start", remembered as "start"

  Scenario: Saving a diagram draws its picture
    Given "Olive Owner" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}" } }
      """
    Then the diagram at "flow" of "Onboarding" has its picture, 120 by 80 pixels
    And the file store holds 1 diagram picture
    And the entry "Onboarding" comes with the picture of the diagram at "flow"

  Scenario: The server sets the picture, whatever the editor sends
    Given "Olive Owner" has created a "Process" entry titled "Onboarding"
    When "Olive Owner" saves the entry "Onboarding" with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}", "id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "width": 1, "height": 1 } }
      """
    Then the request succeeds
    And the diagram at "flow" of "Onboarding" has its picture, 120 by 80 pixels

  Scenario: Each diagram is drawn once per project
    Given "Olive Owner" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}" } }
      """
    And "Olive Owner" has created a "Process" entry with:
      """
      { "title": "Offboarding", "flow": { "xml": "{var:start}" } }
      """
    And a draw.io diagram with a box "Begin", remembered as "begin"
    When "Olive Owner" saves the entry "Onboarding" with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:begin}" } }
      """
    Then draw.io has drawn 2 diagrams
    And the file store holds 2 diagram pictures

  Scenario: Another project draws its own picture of the same diagram
    Given "Olive Owner" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}" } }
      """
    And a project "Archive" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And "Olive Owner" has created a "Process" entry titled "Old onboarding"
    When "Olive Owner" saves the entry "Old onboarding" with:
      """
      { "title": "Old onboarding", "flow": { "xml": "{var:start}" } }
      """
    Then the request succeeds
    And draw.io has drawn 2 diagrams

  Scenario Outline: A diagram that isn't draw.io's isn't saved
    Given "Olive Owner" has created a "Process" entry titled "Onboarding"
    When "Olive Owner" saves the entry "Onboarding" with:
      """
      { "title": "Onboarding", "flow": <flow> }
      """
    Then the field error at "flow" says "<error>"
    And draw.io has drawn 0 diagrams

    Examples:
      | flow                                | error                                                                         |
      | { "xml": "<svg/>" }                 | This isn’t a draw.io diagram (it should start with <mxfile> or <mxGraphModel>) |
      | { "xml": "  " }                     | A diagram is draw.io XML                                                      |

  Scenario: A diagram draw.io can't read isn't saved
    Given "Olive Owner" has created a "Process" entry titled "Onboarding"
    And a diagram draw.io can't read, remembered as "damaged"
    When "Olive Owner" saves the entry "Onboarding" with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:damaged}" } }
      """
    Then the field error at "flow" says "draw.io couldn’t read this diagram"
    And the stored "flow" of "Onboarding" is empty

  Scenario: Without draw.io on the server, diagrams can't be saved
    Given "Olive Owner" has created a "Process" entry titled "Onboarding"
    And draw.io isn't installed on this server
    When "Olive Owner" saves the entry "Onboarding" with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}" } }
      """
    Then the request is refused with status 503
    And the error message contains "draw.io isn’t installed"

  Scenario: The editor draws a diagram's picture as soon as it's saved in draw.io
    When "Olive Owner" renders the XML "{var:start}" in the editor
    Then the request succeeds
    And the response contains:
      """
      { "width": 120, "height": 80 }
      """
    And the response's "url" is a signed diagram picture URL
    When a website loads the diagram picture
    Then the website gets a PNG picture
    And the response has the header "Cache-Control" containing "immutable"
    And the response has the header "X-Content-Type-Options" containing "nosniff"
    And the response has the header "Access-Control-Allow-Origin" containing "*"

  Scenario: A picture URL with a forged signature isn't found
    Given "Olive Owner" renders the XML "{var:start}" in the editor
    And the response's "url" is a signed diagram picture URL
    When a website loads the diagram picture with a forged signature
    Then the request is refused with status 404

  Scenario Outline: The editor's drawing is refused
    When "<who>" renders the XML "<xml>" in the editor
    Then the request is refused with status <status>

    Examples:
      | who            | xml                    | status |
      | Olive Owner    | <svg/>                 | 400    |
      | Olive Owner    | <mxfile>broken</mxfile> | 400    |
      | Sam Subscriber | {var:start}            | 403    |

  Scenario: Readers look pictures up by render id
    Given "Olive Owner" renders the XML "{var:start}" in the editor
    And the response's "url" is a signed diagram picture URL
    When "Sam Subscriber" sends GET "/api/projects/{project}/diagrams?ids={var:diagram render id},nonsense"
    Then the request succeeds
    And the response contains:
      """
      { "{var:diagram render id}": { "url": "{var:diagram picture URL}", "width": 120, "height": 80 } }
      """

  Scenario: Websites get the diagram's XML and its picture
    Given "Olive Owner" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "{var:start}" } }
      """
    And the entry "Onboarding" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/process/entries/{entry:Onboarding}"
    Then the response contains:
      """
      { "entry": { "fields": { "flow": { "xml": "{var:start}", "image": { "width": 120, "height": 80 } } } } }
      """
    When a website loads the diagram picture at the response's "entry.fields.flow.image.url"
    Then the website gets a PNG picture
