RepBot is an app that allows users to award reputation points if a user has been helpful. Its main use case is for help and advice subreddits to help indicate users who have a track record of providing useful solutions.

It allows the OP of a post, a mod, or a trusted user to reply to a user and award them a point using a bot command, which will be stored as their user flair (optional) and stored in a data store. The command can be customisable (by default it is `!award` and `.award`).

The app gets triggered when a comment is posted or edited, but only never award points twice per comment. It triggers on edit to give the user chance to amend a comment to add the "thanks" command if they forget initially.

You can also set an optional post flair if a point is awarded, such as to mark the question as "Resolved".

## Limitations

* The optional leaderboard will not pull in points for users until this app awards one. If you have previously used /u/Clippy_Office_Asst or a similar bot to award reputation points in the past, this will make the leaderboard misleading.
* For flair setting options, if you specify both a CSS class and a flair template, the flair template will be used.

## Suggestions

You may wish to create an automod rule that detects phrases like "thank you" and similar in comments that do not have the trigger command, and reply suggesting that they use the command.

I strongly recommend using a command that is not going to be used in "normal" comments, to avoid awarding points accidentally. If you use a prefix e.g. !award or /award, you will reduce the risk of accidental points awarding.

I recommend testing settings out on a test subreddit before deploying to a real subreddit for the first time.

## Supported Placeholders
NOTE: All placeholders can use single or double curly braces (ie {placeholderBeingUsed} or {{placeholderBeingUsed}})
* `author`: The username of the poster. Will not contain 'u/'.
* `requirement`: The amount of points required before a posting restriction is lifted.
* `name`: The name of points. Specified in 'Point Name'.
* `permalink`: Link to the most recent valid post by the poster.
* `title`: The title of the most recent valid post by the poster.
* `symbol`: The symbol associated with your subreddit installation. Specified in 'Point Symbol'.
* `awardee`: The user being awarded. Will not contain 'u/'.
* `awarder`: The user giving the award. Will not contain 'u/'.
* `total`: The total amount of points a user has.
* `helpPage`: Link to a page explaining how to use the bot. Uses the Old Reddit version of this page.
* `leaderboard`: Link to a page of the subreddit's leaderboard. Uses the Old Reddit version of this page.
* `threshold`: Threshold to become a legend. Specified in 'Legend Threshold'.
* `command`: Notifies the user who has reached the threshold of a special command they can use. Specified in 'Legend/Mod award command'.
* `commandsWithOr`: Lists all valid non-legend/non-mod command(s) specified in 'Trigger Words'. (comma-separated list (if more than 1) (eg "!award, ?award, or /award", "!award or /award")).
* `commandsWithAnd`: Lists all valid non-legend/non-mod command(s) specified in 'Trigger Words'. (comma-separated list (if more than 1) (eg "!award, ?award, and /award", "!award and /award")). 
* `markdownGuide`: Link to Reddit's Markdown Guide.
* `subreddit`: Get the name of the subreddit. Will not contain 'r/'.
* `awardeePage`: Link to a recipient's individual page. Logs all points received and given.
* `awarderPage`: Link to an awarder's individual page. Logs all points received and given.
* `place`: Display the placement of the user in their flair. Usable in 'Flair Formatting'.

## Data Stored

This application stores the reputation score awarded by the app for each user in a Redis data store and (if configured) as the user's flair. It also stores a record that a comment has had a point awarded on it for a period of a week after that point is awarded.

If the application is removed from a subreddit, all data is deleted although the flairs will remain. If the application is subsequently re-installed, the existing flairs will be used as a basis for new point awarding.

## Acknowledgements

[Code edited from u/fsv's reputatorbot](https://github.com/fsvreddit/reputatorbot).

Shoutout to [Beach-Brews](https://reddit.com/u/beach-brews) for helping me transition from Blocks to Web in v24.0.0

Some assistance from [u/Find_The_Sniper](https://reddit.com/u/Find_The_Sniper) in forming v31.7.13

## About

This app is open source and licensed under the BSD 3-Clause License. You can find the source code on GitHub [here](https://github.com/the-gdmo/TheRepBot) and the LICENSE [here](https://github.com/the-gdmo/TheRepBot/blob/main/LICENSE).

NOTE: If you remove the app from your subreddit, it will delete all user specific data and you will have to manually restore it to users. The bot can use numeric flair to update the user's flair, but it cannot do so if there is any special characters between numbers (eg 12!3, 1@6, etc.)

* NOTE: If you have a leaderboard post on your subreddit currently from v28.0.0, I cannot guaranteee that the v31.7.0+ leaderboard will carry over. There is a fair chance you will have to make a new post via `[RepBot] - Create Leaderboard` in the subreddit-level mod/burger menu

# Latest Changes
## 31.7.15
* Update to latest devvit version
* Make the "Enable/Disable Bot" and "Enable Redis Statistics" sliding boolean bars instead of dropdowns
## 31.7.13
* NOTE: From this version on, you will have to manually enable the bot. This is mainly because the bot automatically has settings to send messages (some by dm, some by comment) by default. This can be edited with the dropdowns below the settings.
* Add button to enable or disable the bot (**NOTE: From v31.7.13 on, new or upgraded installations that add this feature must have the "Enable/Disable Bot" set to "Enabled" to actually work (ie "Enable Bot" selected in the dropdown**))
* If both "Enable Redis Statistics" and "Enable/Disable Bot" are set to "Enabled" status, redis statistics will be prioritized and the bot will not function how you would expect
* Add backend method to allow [my developer](https://reddit.com/u/ryry50583583) to check redis storage data without running the rest of the code (running this setting in your own subreddit won't do anything for you if you aren't [my developer](https://reddit.com/u/ryry50583583))
* Do massive overhaul to settings logic and enforce certain settings to contain content that didn't previously have it
* Make pinned comments get updated by the bot if "Comment on Moderator, Super Awarder, Legend, or Guardian Replies?" is set to true and displays the ranks of users who have commented (Moderators, Guardians, Legends, Super Awarders in this order top to bottom)
* Add guardians and legends to the available labels
* Users who receive "Legend Threshold" amount of awards become a legend and get a special flair
* Make custom leaderboard post fully interactable on all devices (previous was too large to fit)
* Slightly modify colors on custom leaderboard post

For older versions, please see the [full changelog](https://github.com/the-gdmo/therepbot/blob/main/changelog.md).