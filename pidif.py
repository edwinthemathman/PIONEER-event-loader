from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))

from Configurables import (
    ApplicationMgr
)
from Gaudi.Configuration import (
    INFO
)

import baseline
from ROOT import PIEventType as EVT

cfg = baseline.RunConfiguration("pidif")

histo_class = [
    baseline.EventClassification("pidif", EVT.kPidif | EVT.kPitar, 0, 0).str()
]

baseline.schedule_full_baseline(cfg, histo_class)

theManager = ApplicationMgr()
theManager.EvtMax = -1
theManager.OutputLevel = INFO

cfg.Schedule(theManager)

