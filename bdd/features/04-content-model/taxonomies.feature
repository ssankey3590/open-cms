Feature: Project taxonomies
  A project taxonomy is a shared vocabulary of hierarchical terms (such as Categories or
  Topics) that content types can reference through taxonomy fields. Editors tag entries
  with terms and filter entries by term, and websites read taxonomies and filter published
  entries by term or subtree through the Delivery API.

  Background:
    Given a project "Website" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Adam Admin   | admin  |
      | Ethan Editor | editor |

  Scenario: Creating, updating and listing a hierarchical taxonomy
    When "Adam Admin" creates a taxonomy "Categories" with terms:
      | uid         | name        | parent      |
      | engineering | Engineering |             |
      | backend     | Backend     | engineering |
      | apis        | APIs        | backend     |
      | design      | Design      |             |
    Then the request succeeds with status 201
    And the response contains:
      """
      { "uid": "categories", "name": "Categories", "version": 1, "termCount": 4 }
      """
    When "Ethan Editor" lists the project's taxonomies
    Then the request succeeds
    And the response contains:
      """
      [{ "uid": "categories", "name": "Categories", "termCount": 4 }]
      """

  Scenario: Editors cannot manage taxonomies
    When "Ethan Editor" creates a taxonomy "Topics" with terms:
      | uid  | name | parent |
      | news | News |        |
    Then the request is refused with status 403

  Scenario: A taxonomy in use by a content type cannot be deleted
    Given "Olive Owner" has created a taxonomy "Categories" with terms:
      | uid         | name        | parent |
      | engineering | Engineering |        |
    And "Olive Owner" creates a content type titled "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "category", "displayName": "Category", "type": "taxonomy", "taxonomy": "categories" }
      ]
      """
    When "Olive Owner" deletes the taxonomy "categories"
    Then the request is refused with status 409 and code "taxonomy_in_use"

  Scenario: Tagging entries, filtering hierarchically, and querying through the Delivery API
    Given "Olive Owner" has created a taxonomy "Categories" with terms:
      | uid         | name        | parent      |
      | engineering | Engineering |             |
      | backend     | Backend     | engineering |
      | apis        | APIs        | backend     |
      | design      | Design      |             |
    And "Olive Owner" creates a content type titled "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "category", "displayName": "Category", "type": "taxonomy", "taxonomy": "categories", "required": true },
        { "uid": "tags", "displayName": "Tags", "type": "taxonomy", "taxonomy": "categories", "multiple": true }
      ]
      """
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "API Handbook", "category": "apis", "tags": ["backend"] }
      """
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Color Systems", "category": "design", "tags": ["design"] }
      """
    When "Ethan Editor" sends GET "/api/projects/{project}/entries?taxonomy=categories&term=engineering"
    Then the request succeeds
    And the response contains:
      """
      { "total": 1, "items": [{ "title": "API Handbook" }] }
      """
    Given the entry "API Handbook" has been published to "production"
    And the entry "Color Systems" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/taxonomies"
    Then the request succeeds
    And the response contains:
      """
      { "taxonomies": [{ "uid": "categories", "name": "Categories" }] }
      """
    When the website requests "/content-types/article/entries?where=%7B%22category%22%3A%7B%22%24under%22%3A%22engineering%22%7D%7D"
    Then the request succeeds
    And the response contains:
      """
      { "entries": [{ "title": "API Handbook" }] }
      """
