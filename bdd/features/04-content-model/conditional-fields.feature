Feature: Conditional field visibility
  A field can specify a showWhen condition referencing a sibling scalar field so it is
  hidden in the form and skipped for required validation when its condition is not met.

  Background:
    Given a project "Docs" with members:
      | name        | role  |
      | Olive Owner | owner |

  Scenario: A required field hidden by showWhen does not block approval, while a visible one does
    When "Olive Owner" sends POST "/api/projects/{project}/content-types" with:
      """
      {
        "uid": "post",
        "title": "Post",
        "titleField": "title",
        "schema": [
          { "uid": "title", "displayName": "Title", "type": "text", "required": true },
          {
            "uid": "kind",
            "displayName": "Kind",
            "type": "select",
            "options": {
              "choices": [
                { "value": "article", "label": "Article" },
                { "value": "video", "label": "Video" }
              ]
            }
          },
          {
            "uid": "video_url",
            "displayName": "Video URL",
            "type": "text",
            "required": true,
            "showWhen": { "field": "kind", "operator": "equals", "value": "video" }
          }
        ]
      }
      """
    Then the request succeeds with status 201
    When "Olive Owner" sends POST "/api/projects/{project}/entries" with:
      """
      { "contentType": "post", "fields": { "title": "Written Guide", "kind": "article", "video_url": "" } }
      """
    Then the request succeeds with status 201
    And the response's "id" is remembered as "article"
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{var:article}/workflow" with:
      """
      { "to": "in_review", "version": 1 }
      """
    Then the request succeeds with status 200
    When "Olive Owner" sends POST "/api/projects/{project}/entries" with:
      """
      { "contentType": "post", "fields": { "title": "Demo Video", "kind": "video", "video_url": "" } }
      """
    Then the request succeeds with status 201
    And the response's "id" is remembered as "video"
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{var:video}/workflow" with:
      """
      { "to": "in_review", "version": 1 }
      """
    Then the request is refused with status 400 and code "invalid_entry"
