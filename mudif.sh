# mudif script

# Step 1: Build geometry
geometry-build baseline_geometry.json || exit 1

# Step 2: Run Geant4 simulation
G4Pioneer mudif.mac || exit 1

# Step 3: Detector Response and Reconstruction
gaudirun.py mudif.py
exit $?