$board = "http://localhost:5200/api"
$key = @{ "X-Edit-Key" = "demo" }

# Upload the files
$image = Invoke-RestMethod "$board/media" -Method Post -Headers $key -ContentType "application/octet-stream" -InFile "C:\Temp\burger.jpg"
$video = Invoke-RestMethod "$board/media" -Method Post -Headers $key -ContentType "application/octet-stream" -InFile "C:\Temp\promo.mp4"

# Put their ids into the sample
$deck = (Get-Content samples/front-menu.json -Raw).Replace("IMAGE_ID", $image.id).Replace("VIDEO_ID", $video.id)

# Save it, assign it to the front screen and deploy
Invoke-RestMethod "$board/decks/front" -Method Put -Headers $key -ContentType "application/json" -Body $deck
Invoke-RestMethod "$board/screens/front" -Method Put -Headers $key -ContentType "application/json" -Body '{"name":"Front","deckId":"front"}'
Invoke-RestMethod "$board/deploy" -Method Post -Headers $key -ContentType "application/json" -Body '{}'