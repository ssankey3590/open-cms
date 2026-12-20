Feature: Draft preview API and live frontend preview
  Teams can configure a site URL on each environment and a preview URL pattern on each
  content type, mint read-only preview tokens (gpt_…), and fetch live unpublished drafts
  through /v1/preview (REST and GraphQL) for staging sites and the entry editor's Frontend view.

  Background:
    Given a project "Blog" with members:
      | name          | role      |
      | Olive Owner   | owner     |
      | Pia Publisher | publisher |
    And the project has a content type "Article" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
      | slug  | Slug  | text | yes      |

  Scenario: Setting a site URL on an environment and a preview URL pattern on a content type
    When "Olive Owner" sets the site URL of environment "staging" to "https://staging.example.com/"
    Then the request succeeds
    And the response contains:
      """
      { "uid": "staging", "baseUrl": "https://staging.example.com" }
      """
    When "Olive Owner" sets the preview URL pattern of content type "article" to "/articles/{{slug}}"
    Then the request succeeds
    And the response contains:
      """
      { "uid": "article", "urlPattern": "/articles/{{slug}}" }
      """

  Scenario: Invalid site URLs and preview URL patterns are refused
    When "Olive Owner" sets the site URL of environment "staging" to "ftp://bad.example.com"
    Then the request is refused with status 400
    When "Olive Owner" sets the preview URL pattern of content type "article" to "articles/{{slug}}"
    Then the request is refused with status 400

  Scenario: A preview token reads live unpublished drafts through /v1/preview and not /v1/delivery
    Given "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Upcoming Launch", "slug": "upcoming-launch" }
      """
    When "Olive Owner" creates a preview token "Staging preview" for the "staging" environment
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Staging preview", "environment": "staging", "preview": true }
      """
    And the new preview token starts with "gpt_"
    When the preview website requests "/content-types/article/entries"
    Then the request succeeds
    And the delivered entries are "Upcoming Launch"
    When the preview website queries GraphQL:
      """
      { articleList { total items { title fields { slug } } } }
      """
    Then the request succeeds
    And the response contains:
      """
      { "data": { "articleList": { "total": 1, "items": [{ "title": "Upcoming Launch", "fields": { "slug": "upcoming-launch" } }] } } }
      """
    When the preview token is sent to "/v1/delivery/content-types"
    Then the request is refused with status 401

  Scenario: Standard delivery tokens cannot read /v1/preview and trashed drafts are hidden
    Given "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Secret Draft", "slug": "secret-draft" }
      """
    And a delivery token for the "staging" environment
    When the delivery token is sent to "/v1/preview/content-types/article/entries"
    Then the request is refused with status 401
    Given "Olive Owner" creates a preview token "Preview site" for the "staging" environment
    When "Olive Owner" deletes the entry "Secret Draft"
    And the preview website requests "/content-types/article/entries"
    Then the request succeeds
    And the delivered entries are ""
