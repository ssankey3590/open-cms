Feature: Backups and restore
  Whoever runs the server backs up everything OpenCMS keeps: the database and every file
  in the file store (uploads, exports, diagram pictures). scripts/backup.sh makes one
  folder per backup with a manifest of every file's size and checksum; scripts/restore.sh
  puts a backup back, but only one that still matches its manifest, so a damaged or
  incomplete backup is never half restored. The database is dumped and restored by
  MongoDB's own tools, which aren't part of these scenarios: a stand-in dump takes their
  place, checked against the manifest like the real one.

  Background:
    Given a project "Brochure" with members:
      | name        | role  |
      | Olive Owner | owner |
    And "Olive Owner" has uploaded the file "logo.png"
    And "Olive Owner" has uploaded the file "price-list.pdf"

  Scenario: A backup holds every file, with its size and checksum
    When the operator makes a backup
    Then the backup's manifest lists the database dump and every file in the file store
    And the backup holds 2 files

  Scenario: Restoring a backup brings every file back exactly
    Given the operator has made a backup
    And the file store has been lost
    When the operator restores the backup
    Then the restore succeeds
    And the file store holds exactly what it held when the backup was made
    When "Olive Owner" downloads "logo.png"
    Then the file received is a png image of 64 by 48 pixels

  Scenario: Files made after the backup are gone after a restore
    Given the operator has made a backup
    And "Olive Owner" has uploaded the file "menu.pdf"
    When the operator restores the backup
    Then the restore succeeds
    And the file store holds exactly what it held when the backup was made

  Scenario: An empty file store can be backed up and restored
    Given "Olive Owner" has deleted the file "logo.png"
    And "Olive Owner" has deleted the file "price-list.pdf"
    And "Olive Owner" empties the Asset Trash
    And the operator has made a backup
    And "Olive Owner" has uploaded the file "menu.pdf"
    When the operator restores the backup
    Then the restore succeeds
    And the file store is empty

  Scenario Outline: A backup that doesn't match its manifest is refused
    Given the operator has made a backup
    And <damage>
    When the operator restores the backup
    Then the restore is refused because "<problem>"
    And the file store is as it was before the restore

    Examples:
      | damage                                             | problem                     |
      | a file in the backup has been changed              | changed: files/             |
      | a file in the backup has been deleted              | missing: files/             |
      | a file has been added to the backup                | not in the manifest: files/ |
      | the database dump in the backup has been changed   | changed: mongo.archive.gz   |
      | the database dump has been deleted from the backup | missing: mongo.archive.gz   |
      | the backup's manifest has been deleted             | no manifest                 |
