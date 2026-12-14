package net.yonder.meetingrecorder

/** The audio writer owns this state. A hardware stall and PCM containing zeros are different:
 * the former needs one retry, while the latter must not discard or interrupt a quiet recording. */
internal class CaptureHealth(now: Long) {
    enum class Action { ACCEPT, WAIT, REBUILD, INTERRUPT }
    private var lastRead = now
    private var missingSince: Long? = null
    private var zeroSamples = 0L
    var retrying = false
        private set
    var silent = false
        private set

    fun check(now: Long, bytes: Int, matching: Boolean, switching: Boolean): Action {
        if (bytes > 0 && bytes % 2 == 0 && matching) {
            lastRead = now
            missingSince = null
            retrying = false
            return Action.ACCEPT
        }
        if (matching || switching) missingSince = null
        else if (missingSince == null) missingSince = now
        if (bytes >= 0 && bytes % 2 == 0 && now - lastRead < 5000 &&
            now - (missingSince ?: now) < 2000) return Action.WAIT
        if (retrying || switching) return Action.INTERRUPT
        lastRead = now
        missingSince = null
        retrying = true
        zeroSamples = 0
        silent = false
        return Action.REBUILD
    }

    fun received(samples: Int, rate: Int, peak: Int) {
        zeroSamples = if (peak == 0) zeroSamples + samples else 0
        silent = zeroSamples >= 10L * rate
    }
}
