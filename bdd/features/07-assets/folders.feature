Feature: Folders for files
  A project's files can be sorted into folders, so a library of hundreds of images and
  documents stays easy to browse. A file is in one folder or in none; folders are one
  level deep, their names unique in the project whatever their case. The Assets tab and a
  file field's picker both show the files of one folder at a time. Only an empty folder
  can be deleted, so deleting a folder never loses a file.

  Background:
    Given a project "Brochure" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Ada Author     | author     |
      | Sam Subscriber | subscriber |

  Scenario: Making folders and uploading into one
    When "Ada Author" makes the folder "Logos"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "name": "Logos", "assets": 0 }
      """
    Given "Ada Author" has made the folder "Photos"
    When "Ada Author" uploads "mark.png" into the folder "Logos"
    Then the request succeeds with status 201
    And the response's "folderId" is "{var:folder Logos}"
    Given "Ada Author" has uploaded the file "loose.pdf"
    When "Sam Subscriber" lists the folders
    Then the folders listed are:
      | name   | files |
      | Logos  | 1     |
      | Photos | 0     |
    And the response's "unfiled" is "1"

  Scenario: Showing the files of one folder, or those in none
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has uploaded "mark.png" into the folder "Logos"
    And "Ada Author" has uploaded "wordmark.png" into the folder "Logos"
    And "Ada Author" has uploaded the file "handbook.pdf"
    When "Sam Subscriber" shows the files in the folder "Logos"
    Then the files listed are:
      | filename     |
      | wordmark.png |
      | mark.png     |
    When "Sam Subscriber" shows the files in no folder
    Then the files listed are:
      | filename     |
      | handbook.pdf |

  Scenario: Moving files between folders
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has made the folder "Photos"
    And "Ada Author" has uploaded the file "beach.png"
    And "Ada Author" has uploaded the file "pier.png"
    When "Ada Author" moves the files "beach.png, pier.png" to the folder "Photos"
    Then the request succeeds
    And the response contains:
      """
      { "moved": 2 }
      """
    When "Ada Author" moves the files "pier.png" to the folder "Logos"
    And "Sam Subscriber" lists the folders
    Then the folders listed are:
      | name   | files |
      | Logos  | 1     |
      | Photos | 1     |
    When "Ada Author" moves the files "pier.png" out of their folder
    And "Sam Subscriber" shows the files in no folder
    Then the files listed are:
      | filename |
      | pier.png |
    And the project's audit log lists, newest first:
      | action               | by         | details                                                   |
      | asset.moved          | Ada Author | { "filename": "pier.png", "from": "Logos", "to": null }    |
      | asset.moved          | Ada Author | { "filename": "pier.png", "from": "Photos", "to": "Logos" } |
      | asset.moved          | Ada Author | { "filename": "pier.png", "from": null, "to": "Photos" }   |
      | asset.moved          | Ada Author | { "filename": "beach.png", "from": null, "to": "Photos" }  |
      | asset.uploaded       | Ada Author | { "filename": "pier.png" }                                |
      | asset.uploaded       | Ada Author | { "filename": "beach.png" }                               |
      | asset_folder.created | Ada Author | { "name": "Photos" }                                      |
      | asset_folder.created | Ada Author | { "name": "Logos" }                                       |

  Scenario: Renaming a folder keeps its files
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has uploaded "mark.png" into the folder "Logos"
    When "Ada Author" renames the folder "Logos" to "Brand"
    Then the request succeeds
    And the response contains:
      """
      { "name": "Brand", "assets": 1 }
      """

  Scenario: Folder names are unique whatever their case
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has made the folder "Photos"
    When "Ada Author" makes the folder "LOGOS"
    Then the request is refused with status 409 and code "folder_exists"
    And the error message contains "A folder named “Logos” already exists"
    When "Ada Author" renames the folder "Photos" to "logos"
    Then the request is refused with status 409 and code "folder_exists"
    When "Ada Author" makes the folder "Press/2026"
    Then the request is refused with status 400
    And the error message contains "Folder names can’t contain /"

  Scenario: Only an empty folder can be deleted
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has uploaded "mark.png" into the folder "Logos"
    When "Ada Author" deletes the folder "Logos"
    Then the request is refused with status 409 and code "folder_not_empty"
    And the error message contains "Move or delete its 1 file first"
    When "Ada Author" moves the files "mark.png" out of their folder
    And "Ada Author" deletes the folder "Logos"
    Then the request succeeds with status 204
    When "Sam Subscriber" lists the folders
    Then the folders listed are:
      | name | files |

  Scenario: Subscribers see folders but can't change them
    Given "Ada Author" has made the folder "Logos"
    And "Ada Author" has uploaded the file "mark.png"
    When "Sam Subscriber" makes the folder "Mine"
    Then the request is refused with status 403
    When "Sam Subscriber" renames the folder "Logos" to "Mine"
    Then the request is refused with status 403
    When "Sam Subscriber" moves the files "mark.png" to the folder "Logos"
    Then the request is refused with status 403
    When "Sam Subscriber" deletes the folder "Logos"
    Then the request is refused with status 403

  Scenario: Nested folders, cycle prevention, and non-empty parent refusal
    Given "Ada Author" has made the folder "Brand"
    When "Ada Author" makes the folder "Logos" inside "Brand"
    Then the request succeeds with status 201
    And the response's "parentId" is "{var:folder Brand}"
    When "Ada Author" deletes the folder "Brand"
    Then the request is refused with status 409 and code "folder_not_empty"
    When "Ada Author" moves the folder "Brand" inside "Logos"
    Then the request is refused with status 400
    And the error message contains "own subfolders"
